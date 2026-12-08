/**
 * TimeKeeper Main Application Controller.
 * Wires routing, live 1s stopwatch ticks, Service Worker registration, Ctrl+K quick-switch,
 * Grindstone-style Away/Idle detection, and all user interactions.
 */
import { store } from './store.js';
import { activeRecords, buildTimesheetReport, findActiveSlice, getSliceDurationMs } from './domain.js';
import { getGitHubToken } from './db.js';
import { testGitHubConnection } from './sync.js';
import {
  buildDetailedSlicesCsv,
  buildPrintableTimesheetHtml,
  buildSummaryCsv,
  downloadFile,
  importGrindstoneCsv,
  parseJsonBackup,
} from './io.js';
import { icon } from './icons.js';
import {
  escapeHtml,
  formatDuration,
  fromLocalDateTimeInput,
  parseDurationInput,
  toLocalDateKey,
  toLocalDateTimeInput,
} from './utils.js';
import { renderTimerView } from './views/timerView.js';
import { renderSlicesView } from './views/slicesView.js';
import { renderClientsView } from './views/clientsView.js';
import { renderReportsView, resolveReportRange } from './views/reportsView.js';
import { renderSettingsView } from './views/settingsView.js';
import {
  renderAwayModal,
  renderClientModal,
  renderQuickSwitchModal,
  renderSliceModal,
  renderSplitSliceModal,
  renderWorkItemModal,
} from './views/modals.js';

const NAV_ITEMS = [
  { id: 'timer', label: 'Timer', icon: 'timer' },
  { id: 'slices', label: 'Slices', icon: 'slices' },
  { id: 'clients', label: 'Clients', icon: 'clients' },
  { id: 'reports', label: 'Reports', icon: 'reports' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

let activeModal = null; // { type, ... }
let lastActivityAt = Date.now();
let awayPromptShown = false;
let lastBadgeState = null;

function updateAppBadge(isRunning, { force = false } = {}) {
  if (typeof navigator === 'undefined' || typeof navigator.setAppBadge !== 'function') return;
  const next = Boolean(isRunning);
  if (!force && next === lastBadgeState) return;
  lastBadgeState = next;
  try {
    if (next) {
      Promise.resolve(navigator.setAppBadge(1)).catch(() => {});
    } else if (typeof navigator.clearAppBadge === 'function') {
      Promise.resolve(navigator.clearAppBadge()).catch(() => {});
    }
  } catch {
    // Ignore when badging is unavailable or permission not granted yet
  }
}

const els = {
  desktopNav: document.getElementById('desktop-nav'),
  mobileNav: document.getElementById('mobile-nav'),
  connectionPill: document.getElementById('connection-pill'),
  sidebarSyncBtn: document.getElementById('sidebar-sync-btn'),
  mobileSyncBtn: document.getElementById('mobile-sync-btn'),
  mobileOfflineDot: document.getElementById('mobile-offline-dot'),
  activeTimerBar: document.getElementById('active-timer-bar'),
  viewRoot: document.getElementById('view-root'),
  printRoot: document.getElementById('print-root'),
  modalRoot: document.getElementById('modal-root'),
  toastRoot: document.getElementById('toast-root'),
};

/* ==================== THEME & STATIC ICON HYDRATION ==================== */

function hydrateStaticIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.getAttribute('data-icon');
    el.innerHTML = icon(name, 16);
  });
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'dark' || theme === 'light') {
    root.setAttribute('data-theme', theme);
  } else {
    root.removeAttribute('data-theme');
  }
}

/* ==================== RENDERING ==================== */

function renderNavigation(state) {
  const activeSlice = findActiveSlice(state.timeSlices);
  const workCount = activeRecords(state.workItems).filter((w) => !w.archived && !w.completed).length;

  els.desktopNav.innerHTML = NAV_ITEMS.map((item) => {
    let badge = '';
    if (item.id === 'timer' && activeSlice) badge = '<span class="nav-badge">LIVE</span>';
    else if (item.id === 'timer' && workCount > 0) badge = `<span class="nav-badge">${workCount}</span>`;
    return `
      <button type="button" class="nav-item ${state.route === item.id ? 'active' : ''}" data-nav="${item.id}">
        ${icon(item.icon, 18)}
        <span>${item.label}</span>
        ${badge}
      </button>
    `;
  }).join('');

  els.mobileNav.innerHTML = NAV_ITEMS.map(
    (item) => `
    <button type="button" class="mobile-nav-btn ${state.route === item.id ? 'active' : ''}" data-nav="${item.id}">
      ${icon(item.icon, 20)}
      <span>${item.label}</span>
    </button>`
  ).join('');

  // Connection & Sync indicators
  const hasSync = Boolean(getGitHubToken());
  els.sidebarSyncBtn.hidden = !hasSync;
  els.mobileSyncBtn.hidden = !hasSync;

  els.sidebarSyncBtn.classList.toggle('spin', Boolean(state.syncMeta.syncing));
  els.mobileSyncBtn.classList.toggle('spin', Boolean(state.syncMeta.syncing));
  const syncLabel = els.sidebarSyncBtn.querySelector('.sync-label');
  if (syncLabel) {
    syncLabel.textContent = state.syncMeta.syncing
      ? 'Syncing…'
      : state.syncMeta.dirty
        ? 'Sync Gist (pending)'
        : 'Sync Gist';
  }

  let dotClass = state.online ? 'online' : 'offline';
  let statusText = state.online ? 'Online · Offline Ready' : 'Offline Mode (Local Saved)';
  if (state.syncMeta.lastSyncError) {
    dotClass = 'error';
    statusText = 'Sync Error (Saved Locally)';
  }
  els.connectionPill.innerHTML = `<span class="status-dot ${dotClass}"></span><span>${escapeHtml(statusText)}</span>`;
  els.mobileOfflineDot.classList.toggle('offline', !state.online);
  els.mobileOfflineDot.title = statusText;
}

function renderActiveTimerBar(state) {
  const active = findActiveSlice(state.timeSlices);
  updateAppBadge(Boolean(active));
  if (!active) {
    els.activeTimerBar.hidden = true;
    els.activeTimerBar.innerHTML = '';
    document.title = 'TimeKeeper — Offline Timesheets';
    return;
  }

  const item = store.getWorkItemById(active.workItemId);
  const client = item?.clientId ? store.getClientById(item.clientId) : null;
  const elapsed = getSliceDurationMs(active, Date.now());
  const formatted = formatDuration(elapsed);

  // Preserve focus/cursor if user is typing in the live note input
  const existingNoteInput = els.activeTimerBar.querySelector('.active-timer-note-input');
  const noteFocused = existingNoteInput && document.activeElement === existingNoteInput && els.activeTimerBar.dataset.sliceId === active.id;

  if (noteFocused) {
    const clockEl = els.activeTimerBar.querySelector('[data-live-elapsed]');
    if (clockEl) clockEl.textContent = formatted;
    document.title = `${formatted} · ${item?.name || 'Timer'} — TimeKeeper`;
    return;
  }

  els.activeTimerBar.hidden = false;
  els.activeTimerBar.dataset.sliceId = active.id;
  els.activeTimerBar.innerHTML = `
    <div class="active-timer-inner">
      <span class="pulse-dot" aria-hidden="true"></span>
      <div class="active-timer-meta">
        <div class="active-timer-title">
          <span>${escapeHtml(item?.name || 'Active Work Item')}</span>
          ${client ? `<span class="active-timer-client">${escapeHtml(client.name)}</span>` : ''}
        </div>
        <input
          type="text"
          class="active-timer-note-input"
          placeholder="Add notes for this time slice…"
          value="${escapeHtml(active.notes || '')}"
          data-input="active-slice-notes"
        />
      </div>
      <div class="active-timer-clock" data-live-elapsed>${formatted}</div>
      <div class="active-timer-actions">
        <button type="button" class="btn-ghost-light" data-action="open-split-modal" data-id="${escapeHtml(active.id)}" title="Split active slice">
          ${icon('split', 15)} Split
        </button>
        <button type="button" class="btn-stop-live" data-action="stop-timer">
          ${icon('stop', 15)} Stop
        </button>
      </div>
    </div>
  `;
  document.title = `${formatted} · ${item?.name || 'Timer'} — TimeKeeper`;
}

function renderCurrentView(state) {
  // Preserve active search input focus & caret across filter re-renders
  const focused = document.activeElement;
  const focusKey = focused?.getAttribute?.('data-input') || null;
  const selStart = focused?.selectionStart ?? null;
  const selEnd = focused?.selectionEnd ?? null;

  let html = '';
  switch (state.route) {
    case 'slices':
      html = renderSlicesView(state);
      break;
    case 'clients':
      html = renderClientsView(state);
      break;
    case 'reports':
      html = renderReportsView(state);
      break;
    case 'settings':
      html = renderSettingsView(state);
      break;
    case 'timer':
    default:
      html = renderTimerView(state);
      break;
  }
  els.viewRoot.innerHTML = html;

  if (focusKey) {
    const nextEl = els.viewRoot.querySelector(`[data-input="${focusKey}"]`);
    if (nextEl) {
      nextEl.focus();
      if (selStart !== null && typeof nextEl.setSelectionRange === 'function') {
        try {
          nextEl.setSelectionRange(selStart, selEnd);
        } catch {
          // Ignore for input types without selectionRange
        }
      }
    }
  }
}

function render(state) {
  applyTheme(state.settings.theme);
  renderNavigation(state);
  renderActiveTimerBar(state);
  renderCurrentView(state);
}

/* ==================== LIVE 1-SECOND STOPWATCH TICK (NO FULL RE-RENDER) ==================== */

function tickLiveTimers() {
  const state = store.state;
  if (!state.loaded) return;
  const active = findActiveSlice(state.timeSlices);
  if (!active) return;

  const now = Date.now();
  const elapsed = getSliceDurationMs(active, now);
  const formatted = formatDuration(elapsed);

  const barClock = els.activeTimerBar.querySelector('[data-live-elapsed]');
  if (barClock) barClock.textContent = formatted;

  const item = store.getWorkItemById(active.workItemId);
  document.title = `${formatted} · ${item?.name || 'Timer'} — TimeKeeper`;

  const todayEl = els.viewRoot.querySelector('[data-live-today-total]');
  if (todayEl) {
    const base = Number(todayEl.dataset.baseMs || 0);
    todayEl.textContent = formatDuration(base + elapsed);
  }

  const itemTodayEl = els.viewRoot.querySelector(`[data-live-item-today="${active.workItemId}"]`);
  if (itemTodayEl) {
    const base = Number(itemTodayEl.dataset.baseMs || 0);
    itemTodayEl.textContent = formatDuration(base + elapsed);
  }

  const itemTotalEl = els.viewRoot.querySelector(`[data-live-item-total="${active.workItemId}"]`);
  if (itemTotalEl) {
    const base = Number(itemTotalEl.dataset.baseMs || 0);
    itemTotalEl.textContent = `Total: ${formatDuration(base + elapsed, { includeSeconds: false })}`;
  }

  const sliceEl = els.viewRoot.querySelector(`[data-live-slice="${active.id}"]`);
  if (sliceEl) {
    sliceEl.textContent = formatted;
  }
}

/* ==================== GRINDSTONE AWAY / IDLE DETECTION ==================== */

function recordActivity() {
  const now = Date.now();
  const thresholdMin = Number(store.state.settings.idleMinutes || 0);
  const active = findActiveSlice(store.state.timeSlices);

  if (thresholdMin > 0 && active && !awayPromptShown && !activeModal) {
    const awayMs = now - lastActivityAt;
    if (awayMs >= thresholdMin * 60_000 && lastActivityAt >= active.startTime) {
      awayPromptShown = true;
      openModal({ type: 'away', idleSince: lastActivityAt, awayMs });
    }
  }
  lastActivityAt = now;
}

/* ==================== MODAL SYSTEM ==================== */

function openModal(modal) {
  activeModal = modal;
  let html = '';
  const state = store.state;
  if (modal.type === 'quick-switch') {
    html = renderQuickSwitchModal(state, modal.query || '');
  } else if (modal.type === 'work-item') {
    html = renderWorkItemModal(state, modal.id || null);
  } else if (modal.type === 'client') {
    html = renderClientModal(state, modal.id || null);
  } else if (modal.type === 'slice') {
    html = renderSliceModal(state, { sliceId: modal.id || null, defaultWorkItemId: modal.workItemId || null });
  } else if (modal.type === 'split-slice') {
    html = renderSplitSliceModal(state, modal.id);
  } else if (modal.type === 'away') {
    html = renderAwayModal(state, { idleSince: modal.idleSince, awayMs: modal.awayMs });
  }

  els.modalRoot.innerHTML = html;
  els.modalRoot.hidden = false;

  // Autofocus primary input inside modal
  const focusTarget = els.modalRoot.querySelector('#qs-input, input:not([type="hidden"]):not([type="checkbox"]), select');
  if (focusTarget) {
    setTimeout(() => focusTarget.focus(), 20);
  }
}

function closeModal() {
  if (activeModal?.type === 'away') {
    awayPromptShown = false;
    lastActivityAt = Date.now();
  }
  activeModal = null;
  els.modalRoot.hidden = true;
  els.modalRoot.innerHTML = '';
}

/* ==================== TOASTS ==================== */

function showToast({ message, type = 'info' }) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  els.toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

/* ==================== EXPORT & PRINT HELPERS ==================== */

function getActiveReportBundle() {
  const state = store.state;
  const now = Date.now();
  const range = resolveReportRange(state, now);
  const clientFilter = state.ui.reportClientFilter || 'all';
  const billableFilter = state.ui.reportBillableFilter || 'all';

  const report = buildTimesheetReport({
    clients: state.clients,
    workItems: state.workItems,
    timeSlices: state.timeSlices,
    startMs: range.startMs,
    endMs: range.endMs,
    clientId: clientFilter,
    billableFilter,
    roundingMinutes: state.settings.roundingMinutes,
    now,
  });

  let clientLabel = 'All Clients';
  if (clientFilter === 'unassigned') clientLabel = 'Unassigned / Internal';
  else if (clientFilter !== 'all') {
    const c = store.getClientById(clientFilter);
    if (c) clientLabel = c.name;
  }

  return { report, range, clientLabel };
}

/* ==================== EVENT DELEGATION ==================== */

document.addEventListener('click', async (event) => {
  // Navigation
  const navBtn = event.target.closest('[data-nav]');
  if (navBtn) {
    const route = navBtn.getAttribute('data-nav');
    store.setRoute(route);
    window.location.hash = route;
    return;
  }

  // Backdrop click closes modal
  if (event.target === els.modalRoot) {
    closeModal();
    return;
  }

  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.getAttribute('data-action');
  const id = actionEl.getAttribute('data-id');

  try {
    switch (action) {
      case 'open-quick-switch':
        openModal({ type: 'quick-switch', query: '' });
        break;
      case 'close-modal':
        closeModal();
        break;
      case 'start-timer':
        await store.startTimer(id);
        break;
      case 'stop-timer':
        await store.stopTimer();
        break;
      case 'sync-now':
        await store.syncNow({ silent: false });
        break;
      case 'filter-timer-client':
        store.setUi({ timerClientFilter: id });
        break;
      case 'toggle-show-completed':
        store.setUi({ showCompletedItems: !store.state.ui.showCompletedItems });
        break;
      case 'open-item-modal':
        openModal({ type: 'work-item', id: id || null });
        break;
      case 'toggle-item-complete':
        await store.toggleWorkItemCompleted(id);
        break;
      case 'delete-work-item':
        if (confirm('Delete this work item and all of its time slices?')) {
          await store.deleteWorkItem(id);
          closeModal();
        }
        break;
      case 'open-client-modal':
        openModal({ type: 'client', id: id || null });
        break;
      case 'pick-client-color': {
        const col = actionEl.getAttribute('data-color');
        const hidden = els.modalRoot.querySelector('#client-color-input');
        if (hidden) hidden.value = col;
        els.modalRoot.querySelectorAll('.swatch-btn').forEach((b) => b.classList.toggle('selected', b === actionEl));
        break;
      }
      case 'delete-client':
        if (confirm('Delete this client? Its work items will remain under Unassigned.')) {
          await store.deleteClient(id);
        }
        break;
      case 'toggle-archived-clients':
        store.setUi({ showArchivedClients: !store.state.ui.showArchivedClients });
        break;
      case 'jump-client-timer':
        store.setUi({ timerClientFilter: id });
        store.setRoute('timer');
        break;
      case 'jump-client-report':
        store.setUi({ reportClientFilter: id });
        store.setRoute('reports');
        break;
      case 'open-slice-modal':
        openModal({
          type: 'slice',
          id: id || null,
          workItemId: actionEl.getAttribute('data-work-item-id') || null,
        });
        break;
      case 'apply-quick-duration': {
        const startInput = els.modalRoot.querySelector('#sl-start');
        const endInput = els.modalRoot.querySelector('#sl-end');
        const durInput = els.modalRoot.querySelector('#sl-quick-dur');
        const startMs = fromLocalDateTimeInput(startInput?.value);
        const durMs = parseDurationInput(durInput?.value);
        if (!startMs || durMs === null) {
          store.toast('Enter a valid start time and duration like "1h 30m" or "45m".', 'error');
        } else {
          endInput.value = toLocalDateTimeInput(startMs + durMs);
          store.toast(`End time adjusted (+${formatDuration(durMs, { includeSeconds: false })}).`);
        }
        break;
      }
      case 'open-split-modal':
        openModal({ type: 'split-slice', id });
        break;
      case 'delete-slice':
        if (confirm('Delete this time slice?')) {
          await store.deleteTimeSlice(id);
        }
        break;
      case 'qs-start-item':
        await store.startTimer(id);
        closeModal();
        break;
      case 'qs-create-and-start': {
        const qInput = els.modalRoot.querySelector('#qs-input');
        const cSelect = els.modalRoot.querySelector('#qs-new-client');
        const name = (qInput?.value || '').trim();
        if (name) {
          await store.saveWorkItem({ name, clientId: cSelect?.value || null, billable: true }, { startImmediately: true });
          closeModal();
        }
        break;
      }
      case 'away-keep':
        await store.resolveAwayTime({ action: 'keep', idleSince: lastActivityAt });
        closeModal();
        break;
      case 'away-discard-continue':
        await store.resolveAwayTime({
          action: 'discard-continue',
          idleSince: Number(actionEl.getAttribute('data-idle-since')),
        });
        closeModal();
        break;
      case 'away-discard-stop':
        await store.resolveAwayTime({
          action: 'discard-stop',
          idleSince: Number(actionEl.getAttribute('data-idle-since')),
        });
        closeModal();
        break;
      case 'away-reassign': {
        const targetItemId = els.modalRoot.querySelector('#away-reassign-item')?.value;
        await store.resolveAwayTime({
          action: 'reassign',
          idleSince: Number(actionEl.getAttribute('data-idle-since')),
          reassignWorkItemId: targetItemId,
          continueOriginal: true,
        });
        closeModal();
        break;
      }
      case 'set-report-preset':
        store.setUi({ reportPreset: id });
        break;
      case 'export-detailed-csv': {
        const { report } = getActiveReportBundle();
        const csv = buildDetailedSlicesCsv(report, store.state.settings.currency);
        downloadFile(`timekeeper-slices-${toLocalDateKey(Date.now())}.csv`, csv, 'text/csv;charset=utf-8');
        store.toast('Exported Detailed Time Slices CSV.', 'success');
        break;
      }
      case 'export-summary-csv': {
        const { report } = getActiveReportBundle();
        const csv = buildSummaryCsv(report, store.state.settings.currency);
        downloadFile(`timekeeper-summary-${toLocalDateKey(Date.now())}.csv`, csv, 'text/csv;charset=utf-8');
        store.toast('Exported Client Summary CSV.', 'success');
        break;
      }
      case 'print-timesheet': {
        const { report, range, clientLabel } = getActiveReportBundle();
        els.printRoot.innerHTML = buildPrintableTimesheetHtml({
          report,
          rangeLabel: range.label,
          startMs: range.startMs,
          endMs: range.endMs,
          clientLabel,
          currency: store.state.settings.currency,
          roundingMinutes: store.state.settings.roundingMinutes,
        });
        window.print();
        break;
      }
      case 'export-json-backup': {
        const cleanSettings = { ...store.state.settings };
        delete cleanSettings.githubToken;
        const payload = JSON.stringify(
          {
            schemaVersion: 1,
            exportedAt: Date.now(),
            clients: store.state.clients,
            workItems: store.state.workItems,
            timeSlices: store.state.timeSlices,
            settings: cleanSettings,
          },
          null,
          2
        );
        downloadFile(`timekeeper-backup-${toLocalDateKey(Date.now())}.json`, payload, 'application/json');
        store.toast('Downloaded full JSON backup.', 'success');
        break;
      }
      case 'copy-gist-id': {
        const gid = store.state.settings.gistId;
        if (gid && navigator.clipboard) {
          await navigator.clipboard.writeText(gid);
          store.toast('Gist ID copied to clipboard.', 'success');
        }
        break;
      }
      case 'test-github-sync': {
        const form = document.getElementById('sync-config-form');
        const fd = new FormData(form);
        const res = await testGitHubConnection({
          token: fd.get('token'),
          gistId: fd.get('gistId'),
          filename: fd.get('gistFilename') || 'timekeeper-data.json',
        });
        if (res.gistId) {
          const gidInput = form.querySelector('#sync-gist-id');
          if (gidInput && !gidInput.value.trim()) gidInput.value = res.gistId;
        }
        store.toast(
          res.gistFound
            ? `Connected as @${res.login} — found private Gist (${res.gistId.slice(0, 8)}…)!`
            : `Authenticated as @${res.login} — ready to create a new private Gist on sync.`,
          'success'
        );
        break;
      }
      case 'enable-app-badge': {
        if (typeof navigator.setAppBadge !== 'function') {
          store.toast('Icon badges require an installed PWA (on iPhone, open TimeKeeper from your Home Screen).', 'error');
          break;
        }
        let perm = typeof Notification !== 'undefined' ? Notification.permission : 'granted';
        if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function' && perm !== 'granted') {
          perm = await Notification.requestPermission();
        }
        if (perm === 'granted') {
          const isRunning = Boolean(findActiveSlice(store.state.timeSlices));
          updateAppBadge(isRunning, { force: true });
          render(store.state);
          store.toast('Icon badge enabled — shows "1" on the app icon while a timer is running.', 'success');
        } else if (perm === 'denied') {
          render(store.state);
          store.toast('Notifications blocked — enable them for TimeKeeper in iOS Settings to show the icon badge.', 'error');
        } else {
          store.toast('Permission was not granted.');
        }
        break;
      }
      case 'check-for-updates': {
        if (!('serviceWorker' in navigator)) {
          window.location.reload();
          break;
        }
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting || reg.installing) {
            store.toast('New version found — reloading…', 'success');
            setTimeout(() => window.location.reload(), 600);
          } else {
            store.toast('You are running the latest cached version.');
          }
        } else {
          window.location.reload();
        }
        break;
      }
    }
  } catch (err) {
    store.toast(err.message || 'Operation failed.', 'error');
  }
});

// Form submissions
document.addEventListener('submit', async (event) => {
  const form = event.target;
  const formId = form?.getAttribute?.('id');
  if (!form || !formId) return;
  event.preventDefault();
  const fd = new FormData(form);

  try {
    if (formId === 'quick-create-form') {
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      await store.saveWorkItem(
        { name, clientId: fd.get('clientId') || null, billable: true },
        { startImmediately: true }
      );
      form.reset();
    } else if (formId === 'work-item-form') {
      await store.saveWorkItem(
        {
          id: fd.get('recordId') || null,
          name: fd.get('name'),
          clientId: fd.get('clientId') || null,
          project: fd.get('project'),
          hourlyRate: fd.get('hourlyRate'),
          estimateMinutes: fd.get('estimateMinutes'),
          tags: fd.get('tags'),
          notes: fd.get('notes'),
          billable: fd.get('billable') === 'on',
        },
        { startImmediately: fd.get('startImmediately') === 'on' }
      );
      closeModal();
    } else if (formId === 'client-form') {
      await store.saveClient({
        id: fd.get('recordId') || null,
        name: fd.get('name'),
        defaultRate: fd.get('defaultRate'),
        color: fd.get('color'),
        notes: fd.get('notes'),
        archived: fd.get('archived') === 'on',
      });
      closeModal();
    } else if (formId === 'slice-form') {
      const startMs = fromLocalDateTimeInput(fd.get('startTime'));
      const endRaw = fd.get('endTime');
      const endMs = endRaw ? fromLocalDateTimeInput(endRaw) : null;
      await store.saveTimeSlice({
        id: fd.get('recordId') || null,
        workItemId: fd.get('workItemId'),
        startTime: startMs,
        endTime: endMs,
        notes: fd.get('notes'),
      });
      closeModal();
    } else if (formId === 'split-slice-form') {
      const splitAt = fromLocalDateTimeInput(fd.get('splitAt'));
      await store.splitSlice(fd.get('sliceId'), splitAt, {
        secondWorkItemId: fd.get('secondWorkItemId') || null,
        secondNotes: fd.get('secondNotes'),
      });
      closeModal();
    } else if (formId === 'sync-config-form') {
      await store.saveSyncConfig({
        token: fd.get('token'),
        gistId: fd.get('gistId'),
        gistFilename: fd.get('gistFilename'),
        autoSync: fd.get('autoSync') === 'on',
      });
      await store.syncNow({ silent: false });
    } else if (formId === 'preferences-form') {
      await store.updateSettings({
        currency: fd.get('currency'),
        roundingMinutes: Number(fd.get('roundingMinutes')),
        idleMinutes: Number(fd.get('idleMinutes')),
        weekStartDay: Number(fd.get('weekStartDay')),
        theme: fd.get('theme'),
      });
      store.toast('Preferences saved.', 'success');
    }
  } catch (err) {
    store.toast(err.message || 'Could not save changes.', 'error');
  }
});

// Live inputs & filter changes
document.addEventListener('input', (event) => {
  const el = event.target;
  if (el.id === 'qs-input' && activeModal?.type === 'quick-switch') {
    const query = el.value;
    activeModal.query = query;
    const temp = document.createElement('div');
    temp.innerHTML = renderQuickSwitchModal(store.state, query);
    const nextResults = temp.querySelector('#qs-results-body');
    const curResults = els.modalRoot.querySelector('#qs-results-body');
    if (nextResults && curResults) curResults.innerHTML = nextResults.innerHTML;
    return;
  }

  const key = el.getAttribute('data-input');
  if (key === 'timer-search') {
    store.setUi({ timerSearch: el.value });
  } else if (key === 'slices-search') {
    store.setUi({ slicesSearch: el.value });
  } else if (key === 'active-slice-notes') {
    store.updateActiveSliceNotes(el.value);
  }
});

document.addEventListener('change', async (event) => {
  const el = event.target;

  // File imports (Grindstone CSV / JSON Backup)
  const importType = el.getAttribute('data-file-import');
  if (importType && el.files && el.files[0]) {
    try {
      const text = await el.files[0].text();
      if (importType === 'grindstone-csv') {
        const res = importGrindstoneCsv(text, {
          clients: store.state.clients,
          workItems: store.state.workItems,
          timeSlices: store.state.timeSlices,
          settings: store.state.settings,
        });
        await store.replaceOrMergeDataset(res.data, { mode: 'merge' });
        store.toast(
          `Imported ${res.stats.addedSlices} slices, ${res.stats.addedItems} items, ${res.stats.addedClients} clients (${res.stats.skippedRows} skipped).`,
          'success'
        );
      } else if (importType === 'json-merge' || importType === 'json-replace') {
        const parsed = parseJsonBackup(text);
        const mode = importType === 'json-replace' ? 'replace' : 'merge';
        if (mode === 'replace' && !confirm('Replace all local data with this backup file?')) {
          el.value = '';
          return;
        }
        await store.replaceOrMergeDataset(parsed, { mode });
        store.toast(mode === 'replace' ? 'Restored JSON backup (replaced local data).' : 'Merged JSON backup cleanly.', 'success');
      }
    } catch (err) {
      store.toast(err.message || 'Import failed.', 'error');
    } finally {
      el.value = '';
    }
    return;
  }

  const changeKey = el.getAttribute('data-change');
  if (changeKey === 'slices-client-filter') {
    store.setUi({ slicesClientFilter: el.value });
  } else if (changeKey === 'report-client-filter') {
    store.setUi({ reportClientFilter: el.value });
  } else if (changeKey === 'report-billable-filter') {
    store.setUi({ reportBillableFilter: el.value });
  } else if (changeKey === 'report-custom-start') {
    store.setUi({ reportCustomStart: el.value });
  } else if (changeKey === 'report-custom-end') {
    store.setUi({ reportCustomEnd: el.value });
  }
});

// Keyboard shortcuts (Grindstone Ctrl+K / Cmd+K Quick Switch, Escape, Enter in palette)
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (activeModal?.type === 'quick-switch') closeModal();
    else openModal({ type: 'quick-switch', query: '' });
    return;
  }

  if (event.key === 'Escape' && activeModal) {
    event.preventDefault();
    closeModal();
    return;
  }

  if (activeModal?.type === 'quick-switch' && event.key === 'Enter') {
    const firstMatch = els.modalRoot.querySelector('.qs-row[data-action="qs-start-item"]');
    const createBtn = els.modalRoot.querySelector('[data-action="qs-create-and-start"]');
    if (firstMatch) {
      event.preventDefault();
      firstMatch.click();
    } else if (createBtn) {
      event.preventDefault();
      createBtn.click();
    }
  }
});

/* ==================== ONLINE/OFFLINE, IDLE & SERVICE WORKER ==================== */

window.addEventListener('online', () => {
  store.setOnline(true);
  store.toast('Back online.', 'success');
});

window.addEventListener('offline', () => {
  store.setOnline(false);
  store.toast('Offline mode — all changes saved locally.');
});

['mousemove', 'keydown', 'touchstart', 'pointerdown'].forEach((evt) => {
  window.addEventListener(evt, recordActivity, { passive: true });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    recordActivity();
    tickLiveTimers();
  }
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // SW registration may be skipped in non-HTTPS / local file origins
    });
  }
}

function handleInitialHash() {
  const hash = window.location.hash.replace('#', '');
  if (hash === 'quick-switch') {
    store.setRoute('timer');
    setTimeout(() => openModal({ type: 'quick-switch', query: '' }), 60);
  } else if (NAV_ITEMS.some((n) => n.id === hash)) {
    store.setRoute(hash);
  }
}

/* ==================== BOOTSTRAP ==================== */

hydrateStaticIcons();
store.subscribe(render);
store.onToast(showToast);

store.init().then(() => {
  handleInitialHash();
  setInterval(tickLiveTimers, 1000);
  registerServiceWorker();
});
