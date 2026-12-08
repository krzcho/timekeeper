/**
 * Reactive central state store for TimeKeeper.
 * Coordinates IndexedDB persistence, Grindstone exclusive timer rules, undo/toast messages,
 * and automatic background GitHub Gist synchronization.
 */
import {
  DEFAULT_SETTINGS,
  activeRecords,
  findActiveSlice,
  mergeDatasets,
  splitTimeSlice,
} from './domain.js';
import { getGitHubToken, loadAllData, saveAllData, setGitHubToken } from './db.js';
import { normalizeGistId, syncWithGitHubGist } from './sync.js';
import { CLIENT_COLORS, debounce, generateId } from './utils.js';

function createInitialSampleData() {
  const now = Date.now();
  const c1 = generateId();
  const c2 = generateId();
  const w1 = generateId();
  const w2 = generateId();
  const w3 = generateId();

  return {
    clients: [
      {
        id: c1,
        name: 'Acme Corp',
        color: '#4f46e5',
        defaultRate: 125,
        notes: 'Retainer client — Net 30',
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      {
        id: c2,
        name: 'Northstar Labs',
        color: '#0d9488',
        defaultRate: 140,
        notes: 'Product engineering',
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ],
    workItems: [
      {
        id: w1,
        clientId: c1,
        name: 'Client Portal Dashboard',
        project: 'Web App',
        billable: true,
        hourlyRate: null,
        tags: ['frontend'],
        notes: 'Tap Start to begin tracking a Grindstone-style time slice.',
        estimateMinutes: 240,
        completed: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      {
        id: w2,
        clientId: c2,
        name: 'API Performance Audit',
        project: 'Backend',
        billable: true,
        hourlyRate: null,
        tags: ['backend'],
        notes: 'Profile slow endpoints and deliver recommendations.',
        estimateMinutes: 180,
        completed: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      {
        id: w3,
        clientId: null,
        name: 'Admin & Invoicing',
        project: 'Internal',
        billable: false,
        hourlyRate: 0,
        tags: ['ops'],
        notes: 'Non-billable internal operations.',
        estimateMinutes: null,
        completed: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ],
    timeSlices: [],
  };
}

class TimeKeeperStore {
  constructor() {
    this.state = {
      loaded: false,
      route: 'timer', // 'timer' | 'slices' | 'clients' | 'reports' | 'settings'
      clients: [],
      workItems: [],
      timeSlices: [],
      settings: { ...DEFAULT_SETTINGS },
      syncMeta: {
        lastSyncedAt: null,
        lastSyncError: null,
        dirty: false,
        syncing: false,
      },
      ui: {
        timerClientFilter: 'all',
        timerSearch: '',
        showCompletedItems: false,
        slicesSearch: '',
        slicesClientFilter: 'all',
        reportPreset: 'this-week',
        reportCustomStart: '',
        reportCustomEnd: '',
        reportClientFilter: 'all',
        reportBillableFilter: 'all',
        showArchivedClients: false,
      },
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    };

    this.listeners = new Set();
    this.toastListeners = new Set();
    this.debouncedAutoSync = debounce(() => {
      if (this.canAutoSync()) {
        this.syncNow({ silent: true });
      }
    }, 2500);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onToast(fn) {
    this.toastListeners.add(fn);
    return () => this.toastListeners.delete(fn);
  }

  toast(message, type = 'info') {
    for (const fn of this.toastListeners) fn({ message, type, id: generateId() });
  }

  notify() {
    for (const fn of this.listeners) fn(this.state);
  }

  async init() {
    const loaded = await loadAllData();
    const isFirstRun =
      loaded.clients.length === 0 &&
      loaded.workItems.length === 0 &&
      loaded.timeSlices.length === 0 &&
      !localStorage.getItem('timekeeper_initialized_v1');

    if (isFirstRun) {
      const sample = createInitialSampleData();
      this.state.clients = sample.clients;
      this.state.workItems = sample.workItems;
      this.state.timeSlices = sample.timeSlices;
      localStorage.setItem('timekeeper_initialized_v1', '1');
      await this.persist({ triggerSync: false });
    } else {
      this.state.clients = loaded.clients;
      this.state.workItems = loaded.workItems;
      this.state.timeSlices = loaded.timeSlices;
      this.state.settings = { ...DEFAULT_SETTINGS, ...loaded.settings };
      this.state.syncMeta = { ...this.state.syncMeta, ...loaded.syncMeta, syncing: false };
    }

    this.state.loaded = true;
    this.notify();

    // Sync on startup if configured & online
    if (this.canAutoSync()) {
      this.syncNow({ silent: true });
    }
  }

  canAutoSync() {
    return Boolean(
      this.state.online &&
        this.state.settings.autoSync &&
        getGitHubToken() &&
        this.state.settings.gistId
    );
  }

  async persist({ triggerSync = true, markDirty = true } = {}) {
    if (markDirty) {
      this.state.syncMeta = { ...this.state.syncMeta, dirty: true };
    }
    await saveAllData({
      clients: this.state.clients,
      workItems: this.state.workItems,
      timeSlices: this.state.timeSlices,
      settings: this.state.settings,
      syncMeta: {
        lastSyncedAt: this.state.syncMeta.lastSyncedAt,
        lastSyncError: this.state.syncMeta.lastSyncError,
        dirty: this.state.syncMeta.dirty,
      },
    });
    this.notify();
    if (triggerSync) {
      this.debouncedAutoSync();
    }
  }

  setRoute(route) {
    if (this.state.route === route) return;
    this.state.route = route;
    this.notify();
  }

  setUi(patch) {
    this.state.ui = { ...this.state.ui, ...patch };
    this.notify();
  }

  setOnline(online) {
    this.state.online = online;
    this.notify();
    if (online && this.state.syncMeta.dirty && this.canAutoSync()) {
      this.syncNow({ silent: true });
    }
  }

  getActiveSlice() {
    return findActiveSlice(this.state.timeSlices);
  }

  getClientById(id) {
    if (!id) return null;
    return activeRecords(this.state.clients).find((c) => c.id === id) || null;
  }

  getWorkItemById(id) {
    if (!id) return null;
    return activeRecords(this.state.workItems).find((w) => w.id === id) || null;
  }

  /* ==================== TIMER ACTIONS (GRINDSTONE EXCLUSIVE) ==================== */

  async startTimer(workItemId, { notes = '' } = {}) {
    const item = this.getWorkItemById(workItemId);
    if (!item) return;

    const now = Date.now();
    const current = this.getActiveSlice();

    // Already timing this exact work item? Do nothing.
    if (current && current.workItemId === workItemId) return;

    // Stop any running slice first (Grindstone exclusive timing)
    if (current) {
      this.state.timeSlices = this.state.timeSlices.map((s) =>
        s.id === current.id ? { ...s, endTime: now, updatedAt: now } : s
      );
    }

    // Re-open item if it was marked completed
    if (item.completed) {
      this.state.workItems = this.state.workItems.map((w) =>
        w.id === item.id ? { ...w, completed: false, updatedAt: now } : w
      );
    }

    const newSlice = {
      id: generateId(),
      workItemId,
      startTime: now,
      endTime: null,
      notes,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    this.state.timeSlices = [...this.state.timeSlices, newSlice];
    await this.persist();
    this.toast(`Timing: ${item.name}`, 'success');
  }

  async stopTimer({ endTime = Date.now(), notes = null } = {}) {
    const current = this.getActiveSlice();
    if (!current) return null;

    const now = Date.now();
    const finalEnd = Math.max(current.startTime, endTime);
    this.state.timeSlices = this.state.timeSlices.map((s) =>
      s.id === current.id
        ? {
            ...s,
            endTime: finalEnd,
            notes: notes !== null ? notes : s.notes,
            updatedAt: now,
          }
        : s
    );
    await this.persist();
    this.toast('Timer stopped & time slice saved.');
    return current.id;
  }

  async updateActiveSliceNotes(notes) {
    const current = this.getActiveSlice();
    if (!current) return;
    const now = Date.now();
    this.state.timeSlices = this.state.timeSlices.map((s) =>
      s.id === current.id ? { ...s, notes, updatedAt: now } : s
    );
    await this.persist();
  }

  /**
   * Resolves Grindstone-style Away/Idle detection prompt:
   * - 'keep': keep away time on current item
   * - 'discard-stop': trim slice to idleSince and stop timer
   * - 'discard-continue': trim slice to idleSince and start a fresh slice now
   * - 'reassign': split active slice at idleSince, assigning away period to another Work Item
   */
  async resolveAwayTime({ action, idleSince, reassignWorkItemId = null, continueOriginal = true }) {
    const current = this.getActiveSlice();
    if (!current) return;
    const now = Date.now();
    const safeIdle = Math.max(current.startTime + 1000, Math.min(idleSince, now - 1000));

    if (action === 'keep') {
      this.toast('Kept away time on current work item.');
      return;
    }

    if (action === 'discard-stop') {
      this.state.timeSlices = this.state.timeSlices.map((s) =>
        s.id === current.id ? { ...s, endTime: safeIdle, updatedAt: now } : s
      );
      await this.persist();
      this.toast('Discarded away time and stopped timer.');
      return;
    }

    if (action === 'discard-continue') {
      this.state.timeSlices = this.state.timeSlices.map((s) =>
        s.id === current.id ? { ...s, endTime: safeIdle, updatedAt: now } : s
      );
      this.state.timeSlices = [
        ...this.state.timeSlices,
        {
          id: generateId(),
          workItemId: current.workItemId,
          startTime: now,
          endTime: null,
          notes: '',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ];
      await this.persist();
      this.toast('Discarded away gap and resumed timing.');
      return;
    }

    if (action === 'reassign' && reassignWorkItemId) {
      this.state.timeSlices = this.state.timeSlices.map((s) =>
        s.id === current.id ? { ...s, endTime: safeIdle, updatedAt: now } : s
      );
      const reassignedSlice = {
        id: generateId(),
        workItemId: reassignWorkItemId,
        startTime: safeIdle,
        endTime: continueOriginal ? now : null,
        notes: 'Reassigned away time',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      const additions = [reassignedSlice];
      if (continueOriginal) {
        additions.push({
          id: generateId(),
          workItemId: current.workItemId,
          startTime: now,
          endTime: null,
          notes: '',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      }
      this.state.timeSlices = [...this.state.timeSlices, ...additions];
      await this.persist();
      this.toast('Reassigned away time cleanly.');
    }
  }

  /* ==================== CLIENTS CRUD ==================== */

  async saveClient(payload) {
    const now = Date.now();
    const existing = payload.id ? this.state.clients.find((c) => c.id === payload.id) : null;
    if (existing) {
      this.state.clients = this.state.clients.map((c) =>
        c.id === existing.id
          ? {
              ...c,
              name: payload.name.trim(),
              color: payload.color || c.color,
              defaultRate: Number(payload.defaultRate || 0),
              notes: payload.notes || '',
              archived: Boolean(payload.archived),
              updatedAt: now,
            }
          : c
      );
      await this.persist();
      this.toast(`Updated client "${payload.name.trim()}"`);
      return existing.id;
    }

    const client = {
      id: generateId(),
      name: payload.name.trim(),
      color: payload.color || CLIENT_COLORS[this.state.clients.length % CLIENT_COLORS.length],
      defaultRate: Number(payload.defaultRate || 0),
      notes: payload.notes || '',
      archived: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.state.clients = [...this.state.clients, client];
    await this.persist();
    this.toast(`Added client "${client.name}"`, 'success');
    return client.id;
  }

  async deleteClient(clientId) {
    const now = Date.now();
    this.state.clients = this.state.clients.map((c) =>
      c.id === clientId ? { ...c, deletedAt: now, updatedAt: now } : c
    );
    // Unassign orphaned work items rather than deleting tracked history
    this.state.workItems = this.state.workItems.map((w) =>
      w.clientId === clientId ? { ...w, clientId: null, updatedAt: now } : w
    );
    await this.persist();
    this.toast('Client deleted (its work items moved to Unassigned).');
  }

  /* ==================== WORK ITEMS CRUD ==================== */

  async saveWorkItem(payload, { startImmediately = false } = {}) {
    const now = Date.now();
    const tags = Array.isArray(payload.tags)
      ? payload.tags
      : String(payload.tags || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

    const parsedRate =
      payload.hourlyRate === '' || payload.hourlyRate === null || payload.hourlyRate === undefined
        ? null
        : Number(payload.hourlyRate);

    const parsedEst =
      payload.estimateMinutes === '' || payload.estimateMinutes === null || payload.estimateMinutes === undefined
        ? null
        : Math.max(0, Number(payload.estimateMinutes));

    const existing = payload.id ? this.state.workItems.find((w) => w.id === payload.id) : null;
    if (existing) {
      this.state.workItems = this.state.workItems.map((w) =>
        w.id === existing.id
          ? {
              ...w,
              clientId: payload.clientId || null,
              name: payload.name.trim(),
              project: (payload.project || '').trim(),
              billable: payload.billable !== undefined ? Boolean(payload.billable) : w.billable,
              hourlyRate: Number.isFinite(parsedRate) ? parsedRate : null,
              tags,
              notes: payload.notes || '',
              estimateMinutes: Number.isFinite(parsedEst) ? parsedEst : null,
              completed: payload.completed !== undefined ? Boolean(payload.completed) : w.completed,
              archived: payload.archived !== undefined ? Boolean(payload.archived) : w.archived,
              updatedAt: now,
            }
          : w
      );
      await this.persist();
      this.toast(`Saved "${payload.name.trim()}"`);
      return existing.id;
    }

    const item = {
      id: generateId(),
      clientId: payload.clientId || null,
      name: payload.name.trim(),
      project: (payload.project || '').trim(),
      billable: payload.billable !== undefined ? Boolean(payload.billable) : true,
      hourlyRate: Number.isFinite(parsedRate) ? parsedRate : null,
      tags,
      notes: payload.notes || '',
      estimateMinutes: Number.isFinite(parsedEst) ? parsedEst : null,
      completed: false,
      archived: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.state.workItems = [...this.state.workItems, item];
    await this.persist({ triggerSync: !startImmediately });
    if (startImmediately) {
      await this.startTimer(item.id);
    } else {
      this.toast(`Created work item "${item.name}"`, 'success');
    }
    return item.id;
  }

  async toggleWorkItemCompleted(workItemId) {
    const item = this.getWorkItemById(workItemId);
    if (!item) return;
    const now = Date.now();
    const nextCompleted = !item.completed;

    // If completing the currently running item, stop its timer first
    const active = this.getActiveSlice();
    if (nextCompleted && active && active.workItemId === workItemId) {
      this.state.timeSlices = this.state.timeSlices.map((s) =>
        s.id === active.id ? { ...s, endTime: now, updatedAt: now } : s
      );
    }

    this.state.workItems = this.state.workItems.map((w) =>
      w.id === workItemId ? { ...w, completed: nextCompleted, updatedAt: now } : w
    );
    await this.persist();
    this.toast(nextCompleted ? `Completed "${item.name}"` : `Reopened "${item.name}"`);
  }

  async deleteWorkItem(workItemId) {
    const now = Date.now();
    this.state.workItems = this.state.workItems.map((w) =>
      w.id === workItemId ? { ...w, deletedAt: now, updatedAt: now } : w
    );
    this.state.timeSlices = this.state.timeSlices.map((s) =>
      s.workItemId === workItemId ? { ...s, deletedAt: now, updatedAt: now } : s
    );
    await this.persist();
    this.toast('Work item and its time slices deleted.');
  }

  /* ==================== TIME SLICES CRUD & SPLIT ==================== */

  async saveTimeSlice(payload) {
    const now = Date.now();
    const startTime = Number(payload.startTime);
    const endTime = payload.endTime === null || payload.endTime === undefined ? null : Number(payload.endTime);

    if (!payload.workItemId) throw new Error('Please choose a work item.');
    if (!Number.isFinite(startTime)) throw new Error('Valid start time is required.');
    if (endTime !== null && endTime < startTime) {
      throw new Error('End time cannot be earlier than start time.');
    }

    const existing = payload.id ? this.state.timeSlices.find((s) => s.id === payload.id) : null;
    if (existing) {
      this.state.timeSlices = this.state.timeSlices.map((s) =>
        s.id === existing.id
          ? {
              ...s,
              workItemId: payload.workItemId,
              startTime,
              endTime,
              notes: payload.notes || '',
              updatedAt: now,
            }
          : s
      );
      await this.persist();
      this.toast('Time slice updated.');
      return existing.id;
    }

    const slice = {
      id: generateId(),
      workItemId: payload.workItemId,
      startTime,
      endTime,
      notes: payload.notes || '',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.state.timeSlices = [...this.state.timeSlices, slice];
    await this.persist();
    this.toast('Manual time slice added.', 'success');
    return slice.id;
  }

  async splitSlice(sliceId, splitAt, { secondWorkItemId = null, secondNotes = null } = {}) {
    const slice = activeRecords(this.state.timeSlices).find((s) => s.id === sliceId);
    if (!slice) return;
    const [first, second] = splitTimeSlice(slice, splitAt, { secondWorkItemId, secondNotes });
    this.state.timeSlices = this.state.timeSlices.map((s) => (s.id === sliceId ? first : s));
    this.state.timeSlices.push(second);
    await this.persist();
    this.toast('Time slice split into two slices.', 'success');
  }

  async deleteTimeSlice(sliceId) {
    const now = Date.now();
    this.state.timeSlices = this.state.timeSlices.map((s) =>
      s.id === sliceId ? { ...s, deletedAt: now, updatedAt: now } : s
    );
    await this.persist();
    this.toast('Time slice deleted.');
  }

  /* ==================== SETTINGS, BACKUP, IMPORT & SYNC ==================== */

  async updateSettings(patch) {
    const now = Date.now();
    this.state.settings = {
      ...this.state.settings,
      ...patch,
      updatedAt: now,
    };
    await this.persist();
  }

  async replaceOrMergeDataset(incomingData, { mode = 'merge' } = {}) {
    const now = Date.now();
    if (mode === 'replace') {
      this.state.clients = incomingData.clients || [];
      this.state.workItems = incomingData.workItems || [];
      this.state.timeSlices = incomingData.timeSlices || [];
      if (incomingData.settings) {
        this.state.settings = {
          ...this.state.settings,
          ...incomingData.settings,
          gistId: this.state.settings.gistId || incomingData.settings.gistId || '',
        };
      }
    } else {
      const merged = mergeDatasets(
        {
          clients: this.state.clients,
          workItems: this.state.workItems,
          timeSlices: this.state.timeSlices,
          settings: this.state.settings,
        },
        incomingData,
        now
      );
      this.state.clients = merged.clients;
      this.state.workItems = merged.workItems;
      this.state.timeSlices = merged.timeSlices;
      this.state.settings = merged.settings;
    }
    localStorage.setItem('timekeeper_initialized_v1', '1');
    await this.persist();
  }

  async saveSyncConfig({ token, gistId, gistFilename, autoSync }) {
    setGitHubToken(token);
    await this.updateSettings({
      gistId: normalizeGistId(gistId),
      gistFilename: (gistFilename || 'timekeeper-data.json').trim() || 'timekeeper-data.json',
      autoSync: Boolean(autoSync),
    });
  }

  async syncNow({ silent = false } = {}) {
    if (this.state.syncMeta.syncing) return;
    const token = getGitHubToken();
    if (!token) {
      if (!silent) this.toast('Configure your GitHub Personal Access Token in Settings first.', 'error');
      return;
    }

    this.state.syncMeta = { ...this.state.syncMeta, syncing: true, lastSyncError: null };
    this.notify();

    try {
      const result = await syncWithGitHubGist({
        token,
        gistId: this.state.settings.gistId,
        filename: this.state.settings.gistFilename,
        localData: {
          clients: this.state.clients,
          workItems: this.state.workItems,
          timeSlices: this.state.timeSlices,
          settings: this.state.settings,
        },
      });

      this.state.clients = result.mergedData.clients;
      this.state.workItems = result.mergedData.workItems;
      this.state.timeSlices = result.mergedData.timeSlices;
      this.state.settings = result.mergedData.settings;
      this.state.syncMeta = {
        lastSyncedAt: result.syncedAt,
        lastSyncError: null,
        dirty: false,
        syncing: false,
      };

      await this.persist({ triggerSync: false, markDirty: false });
      if (!silent) {
        this.toast(
          result.createdNew
            ? `Created private GitHub Gist (${result.gistId.slice(0, 8)}…) and synced!`
            : 'Synced cleanly with GitHub Gist.',
          'success'
        );
      }
    } catch (err) {
      this.state.syncMeta = {
        ...this.state.syncMeta,
        syncing: false,
        lastSyncError: err.message || 'Sync failed',
      };
      await this.persist({ triggerSync: false, markDirty: false });
      if (!silent) {
        this.toast(err.message || 'GitHub Gist sync failed.', 'error');
      }
    }
  }
}

export const store = new TimeKeeperStore();
