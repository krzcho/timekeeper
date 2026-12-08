/**
 * Settings, Free GitHub Gist Sync, Grindstone CSV Import, JSON Backup, and iPhone Install Guide.
 */
import { getGitHubToken } from '../db.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../utils.js';
import { APP_VERSION } from '../version.js';

export function renderSettingsView(state) {
  const s = state.settings;
  const token = getGitHubToken();
  const lastSyncText = state.syncMeta.lastSyncedAt
    ? new Date(state.syncMeta.lastSyncedAt).toLocaleString()
    : 'Never synced yet';

  const currencies = ['USD', 'EUR', 'GBP', 'PLN', 'CAD', 'AUD', 'CHF', 'SEK', 'NOK', 'JPY'];

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Settings &amp; Sync</h1>
        <p class="page-sub">Zero-fee GitHub Gist multi-device sync, billing preferences, and Grindstone migration.</p>
      </div>
    </div>

    <div class="settings-stack">
      <!-- Free GitHub Gist Sync -->
      <section class="card">
        <h2 class="card-title">${icon('sync', 17)} Free Multi-Device Sync (Private GitHub Gist)</h2>
        <p class="field-hint" style="margin-top:-6px;margin-bottom:14px;">
          Keep your iPhone and desktop browser in sync with <strong>$0 hosting fees</strong> and no third-party database.
          Edits made offline on either device merge automatically per record.
        </p>

        <form id="sync-config-form">
          <div class="form-grid">
            <div class="field">
              <label for="sync-token">GitHub Personal Access Token (stored locally only)</label>
              <input
                id="sync-token"
                name="token"
                type="password"
                class="input"
                placeholder="ghp_… (classic token with 'gist' scope)"
                value="${escapeHtml(token)}"
                autocomplete="off"
              />
              <span class="field-hint">Never uploaded to the Gist or included in JSON backups.</span>
            </div>

            <div class="field">
              <label for="sync-gist-id">Private Gist ID (leave blank to auto-detect or create)</label>
              <div style="display:flex;gap:6px;">
                <input
                  id="sync-gist-id"
                  name="gistId"
                  type="text"
                  class="input mono"
                  placeholder="Leave blank to auto-detect existing Gist"
                  value="${escapeHtml(s.gistId || '')}"
                />
                ${
                  s.gistId
                    ? `<button type="button" class="btn btn-sm" data-action="copy-gist-id" title="Copy Gist ID to paste on iPhone">Copy</button>`
                    : ''
                }
              </div>
              <span class="field-hint">Leave blank on iPhone to auto-find your existing TimeKeeper Gist, or paste either the ID or full Gist URL.</span>
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="sync-filename">Gist Filename</label>
              <input
                id="sync-filename"
                name="gistFilename"
                type="text"
                class="input mono"
                value="${escapeHtml(s.gistFilename || 'timekeeper-data.json')}"
              />
            </div>

            <div class="field" style="justify-content:center;">
              <label class="checkbox-row">
                <input type="checkbox" name="autoSync" ${s.autoSync ? 'checked' : ''} />
                <span>Auto-sync whenever changes occur online</span>
              </label>
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px;">
            <button type="submit" class="btn btn-primary">${icon('sync', 15)} Save &amp; Sync Now</button>
            <button type="button" class="btn" data-action="test-github-sync">Test Connection</button>
            <span class="field-hint" style="margin-left:auto;">
              Last sync: <strong>${escapeHtml(lastSyncText)}</strong>
              ${state.syncMeta.dirty ? ' · Unsynced local changes' : ''}
            </span>
          </div>

          ${
            state.syncMeta.lastSyncError
              ? `<div class="info-box" style="margin-top:12px;border-color:var(--danger);color:var(--danger);">${escapeHtml(state.syncMeta.lastSyncError)}</div>`
              : ''
          }
        </form>

        <div class="info-box" style="margin-top:14px;">
          <strong>Quick 60-second setup:</strong>
          <ol>
            <li>On GitHub, go to <strong>Settings → Developer settings → Personal access tokens → Tokens (classic)</strong>.</li>
            <li>Generate a new token with only the <strong><code>gist</code></strong> checkbox selected.</li>
            <li>Paste the token above, leave Gist ID blank, and click <strong>Save &amp; Sync Now</strong> to create a private Gist.</li>
            <li>Open TimeKeeper on your iPhone, paste the same token and Gist ID, and click <strong>Save &amp; Sync Now</strong>.</li>
          </ol>
        </div>
      </section>

      <!-- Timer, Billing & Appearance Preferences -->
      <section class="card">
        <h2 class="card-title">${icon('settings', 17)} Timer, Billing &amp; Appearance</h2>
        <form id="preferences-form">
          <div class="form-grid">
            <div class="field">
              <label for="pref-currency">Default Currency</label>
              <select id="pref-currency" name="currency" class="select">
                ${currencies.map((c) => `<option value="${c}" ${s.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>

            <div class="field">
              <label for="pref-rounding">Billing Rounding Increment</label>
              <select id="pref-rounding" name="roundingMinutes" class="select">
                <option value="0" ${Number(s.roundingMinutes) === 0 ? 'selected' : ''}>Exact (no rounding)</option>
                <option value="1" ${Number(s.roundingMinutes) === 1 ? 'selected' : ''}>1 minute</option>
                <option value="5" ${Number(s.roundingMinutes) === 5 ? 'selected' : ''}>5 minutes</option>
                <option value="6" ${Number(s.roundingMinutes) === 6 ? 'selected' : ''}>6 minutes (0.1 hr)</option>
                <option value="15" ${Number(s.roundingMinutes) === 15 ? 'selected' : ''}>15 minutes (0.25 hr)</option>
                <option value="30" ${Number(s.roundingMinutes) === 30 ? 'selected' : ''}>30 minutes (0.5 hr)</option>
              </select>
            </div>

            <div class="field">
              <label for="pref-idle">Away / Idle Detection Prompt</label>
              <select id="pref-idle" name="idleMinutes" class="select">
                <option value="0" ${Number(s.idleMinutes) === 0 ? 'selected' : ''}>Off</option>
                <option value="5" ${Number(s.idleMinutes) === 5 ? 'selected' : ''}>After 5 minutes</option>
                <option value="10" ${Number(s.idleMinutes) === 10 ? 'selected' : ''}>After 10 minutes</option>
                <option value="15" ${Number(s.idleMinutes) === 15 ? 'selected' : ''}>After 15 minutes (Grindstone default)</option>
                <option value="30" ${Number(s.idleMinutes) === 30 ? 'selected' : ''}>After 30 minutes</option>
                <option value="60" ${Number(s.idleMinutes) === 60 ? 'selected' : ''}>After 60 minutes</option>
              </select>
            </div>

            <div class="field">
              <label for="pref-week">Week Starts On</label>
              <select id="pref-week" name="weekStartDay" class="select">
                <option value="1" ${Number(s.weekStartDay) === 1 ? 'selected' : ''}>Monday</option>
                <option value="0" ${Number(s.weekStartDay) === 0 ? 'selected' : ''}>Sunday</option>
              </select>
            </div>

            <div class="field">
              <label for="pref-theme">Appearance Theme</label>
              <select id="pref-theme" name="theme" class="select">
                <option value="system" ${s.theme === 'system' ? 'selected' : ''}>Match System (Auto)</option>
                <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Light</option>
                <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>Dark</option>
              </select>
            </div>
          </div>

          <button type="submit" class="btn btn-primary">Save Preferences</button>
        </form>
      </section>

      <!-- Backup, Restore & Epiforge Grindstone CSV Migration -->
      <section class="card">
        <h2 class="card-title">${icon('upload', 17)} Data Backup &amp; Epiforge Grindstone Import</h2>
        <div class="form-grid">
          <div class="info-box">
            <strong>Import from Epiforge Grindstone (CSV)</strong>
            <p style="margin:6px 0 10px;">
              Export your Time Slices from Grindstone as CSV (columns like <code>Work Item</code>, <code>Client</code>, <code>Start</code>, <code>End</code>, <code>Notes</code>) and import them here. Duplicates are skipped automatically.
            </p>
            <label class="btn btn-sm">
              ${icon('upload', 14)} Choose Grindstone CSV…
              <input type="file" accept=".csv,text/csv" data-file-import="grindstone-csv" hidden />
            </label>
          </div>

          <div class="info-box">
            <strong>Full JSON Backup &amp; Restore</strong>
            <p style="margin:6px 0 10px;">
              Export everything to a portable JSON file (works great via iCloud Drive / Files app on iPhone).
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" data-action="export-json-backup">${icon('download', 14)} Export JSON</button>
              <label class="btn btn-sm">
                ${icon('upload', 14)} Merge JSON…
                <input type="file" accept=".json,application/json" data-file-import="json-merge" hidden />
              </label>
              <label class="btn btn-sm btn-danger">
                Replace JSON…
                <input type="file" accept=".json,application/json" data-file-import="json-replace" hidden />
              </label>
            </div>
          </div>
        </div>
      </section>

      <!-- iPhone PWA Installation & Icon Badge -->
      <section class="card">
        <h2 class="card-title">${icon('phone', 17)} iPhone &amp; PWA App Icon Badge</h2>
        ${(() => {
          const supportsBadge = typeof navigator !== 'undefined' && typeof navigator.setAppBadge === 'function';
          const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
          let statusLabel = 'Shows a red "1" badge on the Home Screen icon whenever a timer is running.';
          let btnHtml = `<button type="button" class="btn btn-primary btn-sm" data-action="enable-app-badge">Enable Icon Badge</button>`;
          if (!supportsBadge) {
            statusLabel = 'Open TimeKeeper from your iPhone Home Screen (iOS 16.4+) or installed desktop PWA to enable the icon badge.';
            btnHtml = '';
          } else if (perm === 'granted') {
            statusLabel = 'Enabled — a red "1" badge appears on the app icon whenever a timer is active and clears automatically on stop.';
            btnHtml = `<span class="badge badge-billable">Enabled</span>`;
          } else if (perm === 'denied') {
            statusLabel = 'Blocked in system settings — allow Notifications for TimeKeeper in iOS Settings to show the icon badge.';
            btnHtml = `<span class="badge">Blocked</span>`;
          }
          return `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
              <div class="field-hint" style="flex:1;min-width:200px;">${statusLabel}</div>
              ${btnHtml}
            </div>
          `;
        })()}
        <div class="info-box">
          <strong>Install offline on iPhone (Zero Hosting Fees):</strong>
          <ol>
            <li>Host this folder for free on <strong>GitHub Pages</strong> (HTTPS is enabled automatically — workflow included in <code>.github/workflows/deploy.yml</code>).</li>
            <li>Open your GitHub Pages URL in <strong>Safari</strong> on iPhone.</li>
            <li>Tap the <strong>Share</strong> icon (square with up-arrow) → <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
            <li>Launch TimeKeeper from your Home Screen and tap <strong>Enable Icon Badge</strong> above so iOS allows the active-timer badge.</li>
          </ol>
        </div>
      </section>

      <!-- About & Version -->
      <section class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-weight:650;">TimeKeeper <span class="badge mono" style="margin-left:6px;">v${escapeHtml(APP_VERSION)}</span></div>
          <div class="field-hint">Offline-first PWA · Local IndexedDB storage</div>
        </div>
        <button type="button" class="btn btn-sm" data-action="check-for-updates">${icon('sync', 14)} Check for Updates</button>
      </section>
    </div>
  `;
}
