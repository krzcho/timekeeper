/**
 * Zero-fee multi-device sync using a private GitHub Gist.
 * Works directly from iPhone Safari PWA and Desktop browsers with zero backend servers.
 */
import { mergeDatasets } from './domain.js';

const GITHUB_API = 'https://api.github.com';

/**
 * Extracts a clean Gist ID even if the user pasted a full GitHub Gist URL or whitespace.
 */
export function normalizeGistId(input) {
  // Strip whitespace and invisible Unicode control/zero-width chars often inserted on mobile copy/paste
  const raw = String(input || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!raw) return '';
  // Match full URL like https://gist.github.com/user/<id> or https://api.github.com/gists/<id>
  const urlMatch = raw.match(/gist\.github\.com\/(?:[^/\s#?]+\/)?([a-f0-9]{16,64})/i)
    || raw.match(/api\.github\.com\/gists\/([a-f0-9]{16,64})/i);
  if (urlMatch) return urlMatch[1];
  return raw.replace(/^\/+|\/+$/g, '').split(/[?#\s]/)[0].replace(/[^a-zA-Z0-9]/g, '');
}

function buildHeaders(token, { withBody = false } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (withBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function assertSupportedToken(token) {
  if (token.startsWith('github_pat_')) {
    throw new Error(
      'GitHub Fine-Grained tokens (github_pat_…) do not support Gists. Create a Classic Personal Access Token (ghp_…) with the "gist" scope enabled.'
    );
  }
}

/**
 * Searches the authenticated user's Gists for an existing TimeKeeper sync Gist.
 */
async function findExistingTimeKeeperGist({ token, filename }) {
  const res = await fetch(`${GITHUB_API}/gists?per_page=100&_t=${Date.now()}`, {
    method: 'GET',
    headers: buildHeaders(token),
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const gists = await res.json();
  if (!Array.isArray(gists)) return null;

  const match = gists.find(
    (g) =>
      (g.files && Object.prototype.hasOwnProperty.call(g.files, filename)) ||
      (g.description && g.description.includes('TimeKeeper Offline Timesheet Sync Store'))
  );
  return match ? match.id : null;
}

function serializePayload(dataset) {
  const cleanSettings = { ...(dataset.settings || {}) };
  // Never sync device secrets
  delete cleanSettings.githubToken;
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: Date.now(),
      clients: dataset.clients || [],
      workItems: dataset.workItems || [],
      timeSlices: dataset.timeSlices || [],
      settings: cleanSettings,
    },
    null,
    2
  );
}

/**
 * Fetches an existing private Gist and parses the TimeKeeper JSON file.
 */
async function fetchGistDataset({ token, gistId, filename }) {
  const res = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(gistId)}?_t=${Date.now()}`, {
    method: 'GET',
    headers: buildHeaders(token),
    cache: 'no-store',
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(
      `GitHub Gist fetch failed (${res.status}) for ID "${gistId}": ${errText.slice(0, 160) || res.statusText}`
    );
    err.status = res.status;
    throw err;
  }

  const gist = await res.json();
  const file = gist.files?.[filename] || Object.values(gist.files || {}).find((f) => f.filename?.endsWith('.json'));
  if (!file) {
    return { remoteData: null, gist };
  }

  let content = file.content || '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) throw new Error(`Failed to fetch full Gist file (${rawRes.status})`);
    content = await rawRes.text();
  }

  if (!content.trim()) {
    return { remoteData: null, gist };
  }

  const parsed = JSON.parse(content);
  return { remoteData: parsed, gist, actualFilename: file.filename };
}

/**
 * Creates a brand-new secret (private) GitHub Gist initialized with local data.
 */
async function createPrivateGist({ token, filename, dataset }) {
  const res = await fetch(`${GITHUB_API}/gists`, {
    method: 'POST',
    headers: buildHeaders(token, { withBody: true }),
    body: JSON.stringify({
      description: 'TimeKeeper Offline Timesheet Sync Store (Private)',
      public: false,
      files: {
        [filename]: {
          content: serializePayload(dataset),
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to create GitHub Gist (${res.status}): ${errText.slice(0, 160) || res.statusText}`);
  }
  return res.json();
}

/**
 * Updates an existing GitHub Gist with the merged dataset.
 */
async function patchGist({ token, gistId, filename, dataset }) {
  const res = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: buildHeaders(token, { withBody: true }),
    body: JSON.stringify({
      files: {
        [filename]: {
          content: serializePayload(dataset),
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to update GitHub Gist (${res.status}) for ID "${gistId}": ${errText.slice(0, 160) || res.statusText}`);
  }
  return res.json();
}

/**
 * Performs a full two-way offline-safe sync with GitHub Gist:
 * 1. If no gistId yet, creates a private Gist and returns its ID.
 * 2. Otherwise fetches remote Gist, runs LWW per-record merge, and writes merged result back.
 */
export async function syncWithGitHubGist({ token, gistId, filename = 'timekeeper-data.json', localData }) {
  const cleanToken = String(token || '').trim();
  let cleanGistId = normalizeGistId(gistId);
  const cleanFilename = String(filename || 'timekeeper-data.json').trim() || 'timekeeper-data.json';

  if (!cleanToken) {
    throw new Error('GitHub Personal Access Token is required to sync.');
  }
  assertSupportedToken(cleanToken);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are currently offline. Changes are safely saved locally and will sync when back online.');
  }

  // If no Gist ID provided, auto-discover an existing TimeKeeper Gist on this GitHub account first
  if (!cleanGistId) {
    cleanGistId = (await findExistingTimeKeeperGist({ token: cleanToken, filename: cleanFilename })) || '';
  }

  if (!cleanGistId) {
    const created = await createPrivateGist({
      token: cleanToken,
      filename: cleanFilename,
      dataset: localData,
    });
    return {
      gistId: created.id,
      filename: cleanFilename,
      mergedData: {
        ...localData,
        settings: {
          ...localData.settings,
          gistId: created.id,
          gistFilename: cleanFilename,
        },
      },
      createdNew: true,
      syncedAt: Date.now(),
    };
  }

  let fetched;
  try {
    fetched = await fetchGistDataset({
      token: cleanToken,
      gistId: cleanGistId,
      filename: cleanFilename,
    });
  } catch (err) {
    // If the saved/entered Gist ID returned 404, try auto-discovering the real TimeKeeper Gist on this account
    if (err.status === 404) {
      const recoveredId = await findExistingTimeKeeperGist({ token: cleanToken, filename: cleanFilename });
      if (recoveredId && recoveredId !== cleanGistId) {
        cleanGistId = recoveredId;
        fetched = await fetchGistDataset({
          token: cleanToken,
          gistId: cleanGistId,
          filename: cleanFilename,
        });
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  const { remoteData, actualFilename } = fetched;

  const targetFilename = actualFilename || cleanFilename;
  const mergedData = remoteData ? mergeDatasets(localData, remoteData) : localData;
  mergedData.settings = {
    ...mergedData.settings,
    gistId: cleanGistId,
    gistFilename: targetFilename,
  };

  await patchGist({
    token: cleanToken,
    gistId: cleanGistId,
    filename: targetFilename,
    dataset: mergedData,
  });

  return {
    gistId: cleanGistId,
    filename: targetFilename,
    mergedData,
    createdNew: false,
    syncedAt: Date.now(),
  };
}

/**
 * Validates token (and optional Gist ID) without modifying data.
 */
export async function testGitHubConnection({ token, gistId, filename = 'timekeeper-data.json' }) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) throw new Error('Enter a GitHub Personal Access Token first.');
  assertSupportedToken(cleanToken);

  const userRes = await fetch(`${GITHUB_API}/user?_t=${Date.now()}`, {
    headers: buildHeaders(cleanToken),
    cache: 'no-store',
  });
  if (!userRes.ok) {
    throw new Error(`Invalid GitHub token (${userRes.status}). Make sure the "gist" scope is enabled.`);
  }
  const scopesHeader = userRes.headers.get('x-oauth-scopes');
  if (scopesHeader !== null) {
    const scopes = scopesHeader.split(',').map((s) => s.trim().toLowerCase());
    if (!scopes.includes('gist')) {
      throw new Error('This token is missing the "gist" scope. Generate a Classic token with the "gist" checkbox enabled.');
    }
  }
  const user = await userRes.json();

  const cleanGistId = normalizeGistId(gistId);
  if (cleanGistId) {
    const gRes = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(cleanGistId)}?_t=${Date.now()}`, {
      headers: buildHeaders(cleanToken),
      cache: 'no-store',
    });
    if (!gRes.ok) {
      throw new Error(
        `Authenticated as @${user.login}, but Gist "${cleanGistId}" returned ${gRes.status}. Verify the Gist ID (or leave Gist ID blank to auto-detect) and confirm your Classic token has the "gist" scope.`
      );
    }
    return { login: user.login, gistFound: true, gistId: cleanGistId };
  }

  const discoveredId = await findExistingTimeKeeperGist({ token: cleanToken, filename });
  return { login: user.login, gistFound: Boolean(discoveredId), gistId: discoveredId || '' };
}
