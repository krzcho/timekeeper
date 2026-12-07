/**
 * Pure domain logic for TimeKeeper (Grindstone-inspired Work Items, Time Slices, Clients, Billing, and Sync Merge).
 * Designed with zero browser-only globals so it is 100% unit-testable in Node.js.
 */
import { generateId, toLocalDateKey } from './utils.js';

export const DEFAULT_SETTINGS = Object.freeze({
  currency: 'USD',
  theme: 'system', // 'system' | 'light' | 'dark'
  idleMinutes: 15, // 0 = disabled
  roundingMinutes: 0, // 0, 1, 5, 6 (0.1h), 15, 30
  weekStartDay: 1, // 1 = Monday, 0 = Sunday
  autoSync: true,
  gistId: '',
  gistFilename: 'timekeeper-data.json',
});

/**
 * Computes raw duration in ms for a time slice.
 */
export function getSliceDurationMs(slice, now = Date.now()) {
  if (!slice || slice.deletedAt) return 0;
  const end = slice.endTime === null || slice.endTime === undefined ? now : slice.endTime;
  return Math.max(0, end - slice.startTime);
}

/**
 * Rounds duration up/nearest to configured billing increment (in minutes).
 * Standard consulting billing rounds to nearest increment (with minimum 1 increment if > 0 when rounding > 0).
 */
export function roundDurationMs(ms, roundingMinutes = 0) {
  const safe = Math.max(0, ms || 0);
  if (!roundingMinutes || roundingMinutes <= 0 || safe === 0) return safe;
  const inc = roundingMinutes * 60_000;
  const rounded = Math.round(safe / inc) * inc;
  return rounded === 0 ? inc : rounded;
}

/**
 * Resolves effective hourly rate for a work item (item override -> client default -> 0).
 */
export function getEffectiveRate(workItem, client) {
  if (!workItem || !workItem.billable) return 0;
  if (workItem.hourlyRate !== null && workItem.hourlyRate !== undefined && workItem.hourlyRate !== '') {
    return Number(workItem.hourlyRate) || 0;
  }
  if (client && client.defaultRate !== null && client.defaultRate !== undefined) {
    return Number(client.defaultRate) || 0;
  }
  return 0;
}

export function calculateBillableAmount(ms, rate) {
  if (!ms || !rate) return 0;
  return (ms / 3_600_000) * Number(rate);
}

/**
 * Returns active (non-deleted) records.
 */
export function activeRecords(list) {
  return (list || []).filter((r) => !r.deletedAt);
}

/**
 * Finds the currently running time slice (if any).
 */
export function findActiveSlice(timeSlices) {
  return activeRecords(timeSlices).find((s) => s.endTime === null) || null;
}

/**
 * Splits a time slice into two slices at `splitAt` (epoch ms).
 * Preserves running status on the second slice if the original slice was running.
 */
export function splitTimeSlice(slice, splitAt, { secondWorkItemId = null, secondNotes = null, now = Date.now() } = {}) {
  const effectiveEnd = slice.endTime === null ? now : slice.endTime;
  if (splitAt <= slice.startTime || splitAt >= effectiveEnd) {
    throw new Error('Split time must be strictly between slice start and end.');
  }
  const first = {
    ...slice,
    endTime: splitAt,
    updatedAt: now,
  };
  const second = {
    id: generateId(),
    workItemId: secondWorkItemId || slice.workItemId,
    startTime: splitAt,
    endTime: slice.endTime, // stays null if originally running
    notes: secondNotes !== null ? secondNotes : slice.notes,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  return [first, second];
}

/**
 * Computes date range boundaries [startMs, endMs] for common timesheet presets.
 */
export function getDateRangePreset(preset, { now = Date.now(), weekStartDay = 1 } = {}) {
  const d = new Date(now);
  const startOfDay = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 0, 0, 0, 0).getTime();
  const endOfDay = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 23, 59, 59, 999).getTime();

  if (preset === 'today') {
    return { startMs: startOfDay(d), endMs: endOfDay(d), label: 'Today' };
  }
  if (preset === 'yesterday') {
    const y = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    return { startMs: startOfDay(y), endMs: endOfDay(y), label: 'Yesterday' };
  }
  if (preset === 'this-week' || preset === 'last-week') {
    const day = d.getDay();
    const diff = (day - weekStartDay + 7) % 7;
    const weekStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
    if (preset === 'last-week') {
      weekStart.setDate(weekStart.getDate() - 7);
    }
    const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6);
    return {
      startMs: startOfDay(weekStart),
      endMs: endOfDay(weekEnd),
      label: preset === 'this-week' ? 'This Week' : 'Last Week',
    };
  }
  if (preset === 'this-month') {
    const first = new Date(d.getFullYear(), d.getMonth(), 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return { startMs: startOfDay(first), endMs: endOfDay(last), label: 'This Month' };
  }
  if (preset === 'last-month') {
    const first = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    const last = new Date(d.getFullYear(), d.getMonth(), 0);
    return { startMs: startOfDay(first), endMs: endOfDay(last), label: 'Last Month' };
  }
  if (preset === 'all') {
    return { startMs: 0, endMs: Number.MAX_SAFE_INTEGER, label: 'All Time' };
  }
  return { startMs: startOfDay(d), endMs: endOfDay(d), label: 'Today' };
}

/**
 * Clips a slice's duration to a [startMs, endMs] window so cross-midnight or cross-month slices are counted accurately.
 */
export function getClippedSliceDurationMs(slice, windowStartMs, windowEndMs, now = Date.now()) {
  if (!slice || slice.deletedAt) return 0;
  const s = slice.startTime;
  const e = slice.endTime === null ? now : slice.endTime;
  const clippedStart = Math.max(s, windowStartMs);
  const clippedEnd = Math.min(e, windowEndMs);
  return Math.max(0, clippedEnd - clippedStart);
}

/**
 * Aggregates timesheet report data across clients, work items, and days.
 */
export function buildTimesheetReport({
  clients,
  workItems,
  timeSlices,
  startMs = 0,
  endMs = Number.MAX_SAFE_INTEGER,
  clientId = 'all',
  billableFilter = 'all', // 'all' | 'billable' | 'non-billable'
  roundingMinutes = 0,
  now = Date.now(),
}) {
  const clientMap = new Map(activeRecords(clients).map((c) => [c.id, c]));
  const itemMap = new Map(activeRecords(workItems).map((w) => [w.id, w]));

  const filteredSlices = [];
  const byClientMap = new Map();
  const byItemMap = new Map();
  const byDayMap = new Map();

  let totalRawMs = 0;
  let totalRoundedMs = 0;
  let billableMs = 0;
  let totalAmount = 0;

  for (const slice of activeRecords(timeSlices)) {
    const item = itemMap.get(slice.workItemId);
    if (!item) continue;
    const client = item.clientId ? clientMap.get(item.clientId) || null : null;

    if (clientId !== 'all') {
      if (clientId === 'unassigned' && item.clientId) continue;
      if (clientId !== 'unassigned' && item.clientId !== clientId) continue;
    }
    if (billableFilter === 'billable' && !item.billable) continue;
    if (billableFilter === 'non-billable' && item.billable) continue;

    const rawMs = getClippedSliceDurationMs(slice, startMs, endMs, now);
    if (rawMs <= 0) continue;

    const roundedMs = roundDurationMs(rawMs, roundingMinutes);
    const rate = getEffectiveRate(item, client);
    const amount = item.billable ? calculateBillableAmount(roundedMs, rate) : 0;

    totalRawMs += rawMs;
    totalRoundedMs += roundedMs;
    if (item.billable) billableMs += roundedMs;
    totalAmount += amount;

    filteredSlices.push({
      slice,
      item,
      client,
      rawMs,
      roundedMs,
      rate,
      amount,
    });

    // Client rollup
    const cKey = client ? client.id : 'unassigned';
    if (!byClientMap.has(cKey)) {
      byClientMap.set(cKey, {
        clientId: cKey,
        name: client ? client.name : 'Unassigned / Internal',
        color: client ? client.color : '#64748b',
        rawMs: 0,
        roundedMs: 0,
        billableMs: 0,
        amount: 0,
        sliceCount: 0,
      });
    }
    const cEntry = byClientMap.get(cKey);
    cEntry.rawMs += rawMs;
    cEntry.roundedMs += roundedMs;
    if (item.billable) cEntry.billableMs += roundedMs;
    cEntry.amount += amount;
    cEntry.sliceCount += 1;

    // Work Item rollup
    if (!byItemMap.has(item.id)) {
      byItemMap.set(item.id, {
        workItemId: item.id,
        name: item.name,
        project: item.project || '',
        clientId: cKey,
        clientName: client ? client.name : 'Unassigned / Internal',
        clientColor: client ? client.color : '#64748b',
        billable: item.billable,
        rate,
        rawMs: 0,
        roundedMs: 0,
        amount: 0,
        sliceCount: 0,
      });
    }
    const iEntry = byItemMap.get(item.id);
    iEntry.rawMs += rawMs;
    iEntry.roundedMs += roundedMs;
    iEntry.amount += amount;
    iEntry.sliceCount += 1;

    // Day rollup (grouped by slice start local date)
    const dayKey = toLocalDateKey(Math.max(slice.startTime, startMs));
    if (!byDayMap.has(dayKey)) {
      byDayMap.set(dayKey, { dateKey: dayKey, rawMs: 0, roundedMs: 0, billableMs: 0, amount: 0 });
    }
    const dEntry = byDayMap.get(dayKey);
    dEntry.rawMs += rawMs;
    dEntry.roundedMs += roundedMs;
    if (item.billable) dEntry.billableMs += roundedMs;
    dEntry.amount += amount;
  }

  filteredSlices.sort((a, b) => b.slice.startTime - a.slice.startTime);

  return {
    totalRawMs,
    totalRoundedMs,
    billableMs,
    nonBillableMs: totalRoundedMs - billableMs,
    totalAmount,
    sliceCount: filteredSlices.length,
    slices: filteredSlices,
    byClient: [...byClientMap.values()].sort((a, b) => b.roundedMs - a.roundedMs),
    byItem: [...byItemMap.values()].sort((a, b) => b.roundedMs - a.roundedMs),
    byDay: [...byDayMap.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
  };
}

/**
 * Deterministic Last-Write-Wins (LWW) per-record merge for offline-first multi-device sync (iPhone + Desktop).
 * Uses `updatedAt` timestamps and `deletedAt` tombstones so offline edits & deletions never silently clobber each other.
 */
export function mergeRecordLists(localList = [], remoteList = []) {
  const map = new Map();
  for (const rec of localList) {
    if (rec && rec.id) map.set(rec.id, rec);
  }
  for (const rec of remoteList) {
    if (!rec || !rec.id) continue;
    const existing = map.get(rec.id);
    if (!existing) {
      map.set(rec.id, rec);
    } else {
      const localTs = Number(existing.updatedAt || existing.createdAt || 0);
      const remoteTs = Number(rec.updatedAt || rec.createdAt || 0);
      if (remoteTs > localTs) {
        map.set(rec.id, rec);
      } else if (remoteTs === localTs && rec.deletedAt && !existing.deletedAt) {
        // Tie-breaker prefers explicit deletion tombstone
        map.set(rec.id, rec);
      }
    }
  }
  return [...map.values()];
}

/**
 * Merges full local and remote TimeKeeper datasets safely.
 * Enforces Grindstone's exclusive-timer invariant: if two devices both started timers offline,
 * the most recently started active slice stays running and any older conflicting running slice is closed at the newer slice's startTime.
 */
export function mergeDatasets(localData, remoteData, now = Date.now()) {
  const clients = mergeRecordLists(localData?.clients, remoteData?.clients);
  const workItems = mergeRecordLists(localData?.workItems, remoteData?.workItems);
  let timeSlices = mergeRecordLists(localData?.timeSlices, remoteData?.timeSlices);

  // Enforce exclusive running timer invariant
  const running = timeSlices.filter((s) => !s.deletedAt && s.endTime === null);
  if (running.length > 1) {
    running.sort((a, b) => b.startTime - a.startTime);
    const winner = running[0];
    const loserIds = new Set(running.slice(1).map((s) => s.id));
    timeSlices = timeSlices.map((s) => {
      if (!loserIds.has(s.id)) return s;
      const closedEnd = Math.max(s.startTime, Math.min(winner.startTime, now));
      return {
        ...s,
        endTime: closedEnd,
        updatedAt: Math.max(s.updatedAt || 0, now),
      };
    });
  }

  // Merge non-secret settings (keep local token/gist credentials intact)
  const localSettings = localData?.settings || {};
  const remoteSettings = remoteData?.settings || {};
  const localSettingsTs = Number(localSettings.updatedAt || 0);
  const remoteSettingsTs = Number(remoteSettings.updatedAt || 0);
  const chosenShared = remoteSettingsTs > localSettingsTs ? remoteSettings : localSettings;

  const settings = {
    ...DEFAULT_SETTINGS,
    ...chosenShared,
    // Always preserve device-local sync connection config
    gistId: localSettings.gistId || remoteSettings.gistId || '',
    gistFilename: localSettings.gistFilename || remoteSettings.gistFilename || DEFAULT_SETTINGS.gistFilename,
    autoSync: localSettings.autoSync !== undefined ? localSettings.autoSync : DEFAULT_SETTINGS.autoSync,
    theme: localSettings.theme || DEFAULT_SETTINGS.theme,
  };

  return {
    schemaVersion: 1,
    exportedAt: now,
    clients,
    workItems,
    timeSlices,
    settings,
  };
}
