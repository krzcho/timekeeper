/**
 * Zero-fee multi-device sync using a private GitHub Gist.
 * Works directly from iPhone Safari PWA and Desktop browsers with zero backend servers.
 */
import { mergeDatasets } from './domain.js';

const GITHUB_API = 'https://api.github.com';

function buildHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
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
  const res = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(gistId)}`, {
    method: 'GET',
    headers: buildHeaders(token),
    cache: 'no-store',
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub Gist fetch failed (${res.status}): ${errText.slice(0, 160) || res.statusText}`);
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
    headers: buildHeaders(token),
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
    headers: buildHeaders(token),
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
    throw new Error(`Failed to update GitHub Gist (${res.status}): ${errText.slice(0, 160) || res.statusText}`);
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
  const cleanGistId = String(gistId || '').trim();
  const cleanFilename = String(filename || 'timekeeper-data.json').trim() || 'timekeeper-data.json';

  if (!cleanToken) {
    throw new Error('GitHub Personal Access Token is required to sync.');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are currently offline. Changes are safely saved locally and will sync when back online.');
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

  const { remoteData, actualFilename } = await fetchGistDataset({
    token: cleanToken,
    gistId: cleanGistId,
    filename: cleanFilename,
  });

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
export async function testGitHubConnection({ token, gistId }) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) throw new Error('Enter a GitHub Personal Access Token first.');

  const userRes = await fetch(`${GITHUB_API}/user`, {
    headers: buildHeaders(cleanToken),
    cache: 'no-store',
  });
  if (!userRes.ok) {
    throw new Error(`Invalid GitHub token (${userRes.status}). Make sure the "gist" scope is enabled.`);
  }
  const user = await userRes.json();

  if (gistId && gistId.trim()) {
    const gRes = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(gistId.trim())}`, {
      headers: buildHeaders(cleanToken),
      cache: 'no-store',
    });
    if (!gRes.ok) {
      throw new Error(`Authenticated as @${user.login}, but Gist "${gistId.trim()}" could not be accessed (${gRes.status}).`);
    }
    return { login: user.login, gistFound: true };
  }
  return { login: user.login, gistFound: false };
}
