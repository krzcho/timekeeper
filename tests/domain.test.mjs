import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimesheetReport,
  calculateBillableAmount,
  getEffectiveRate,
  mergeDatasets,
  roundDurationMs,
  splitTimeSlice,
} from '../src/domain.js';
import { formatDuration, parseDurationInput } from '../src/utils.js';
import { normalizeGistId } from '../src/sync.js';

test('normalizeGistId extracts clean Gist ID from raw IDs and full URLs', () => {
  assert.equal(normalizeGistId('a1b2c3d4e5f60718293a4b5c6d7e8f90'), 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(
    normalizeGistId('https://gist.github.com/krzcho/a1b2c3d4e5f60718293a4b5c6d7e8f90#file-timekeeper-data-json'),
    'a1b2c3d4e5f60718293a4b5c6d7e8f90'
  );
  assert.equal(normalizeGistId('  a1b2c3d4e5f60718293a4b5c6d7e8f90/  '), 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(normalizeGistId(''), '');
});

test('parseDurationInput parses flexible Grindstone-style duration formats', () => {
  assert.equal(parseDurationInput('1h 30m'), 5_400_000);
  assert.equal(parseDurationInput('1.5h'), 5_400_000);
  assert.equal(parseDurationInput('1:30'), 5_400_000);
  assert.equal(parseDurationInput('0:45:10'), 2_710_000);
  assert.equal(parseDurationInput('45m'), 2_700_000);
  assert.equal(parseDurationInput('30'), 1_800_000);
  assert.equal(parseDurationInput('invalid'), null);
});

test('roundDurationMs rounds to configured consulting increments', () => {
  assert.equal(roundDurationMs(10 * 60_000, 0), 10 * 60_000);
  assert.equal(roundDurationMs(7 * 60_000, 15), 15 * 60_000);
  assert.equal(roundDurationMs(23 * 60_000, 15), 30 * 60_000);
  assert.equal(roundDurationMs(2 * 60_000, 15), 15 * 60_000); // minimum 1 increment when > 0
  assert.equal(roundDurationMs(0, 15), 0);
});

test('splitTimeSlice splits cleanly and preserves running state on second slice', () => {
  const start = 1_700_000_000_000;
  const now = start + 3_600_000;
  const mid = start + 1_800_000;

  const runningSlice = {
    id: 's1',
    workItemId: 'w1',
    startTime: start,
    endTime: null,
    notes: 'Initial task',
    createdAt: start,
    updatedAt: start,
    deletedAt: null,
  };

  const [first, second] = splitTimeSlice(runningSlice, mid, {
    secondWorkItemId: 'w2',
    secondNotes: 'Switched mid-way',
    now,
  });

  assert.equal(first.id, 's1');
  assert.equal(first.startTime, start);
  assert.equal(first.endTime, mid);
  assert.equal(second.workItemId, 'w2');
  assert.equal(second.startTime, mid);
  assert.equal(second.endTime, null);
  assert.equal(second.notes, 'Switched mid-way');
});

test('buildTimesheetReport computes billable amounts, overrides, and window clipping accurately', () => {
  const clients = [
    { id: 'c1', name: 'Acme', color: '#4f46e5', defaultRate: 100, deletedAt: null },
  ];
  const workItems = [
    { id: 'w1', clientId: 'c1', name: 'Build Feature', billable: true, hourlyRate: null, deletedAt: null },
    { id: 'w2', clientId: 'c1', name: 'Urgent Patch', billable: true, hourlyRate: 150, deletedAt: null },
    { id: 'w3', clientId: 'c1', name: 'Internal Prep', billable: false, hourlyRate: 100, deletedAt: null },
  ];
  const base = new Date('2026-12-07T09:00:00Z').getTime();
  const timeSlices = [
    { id: 's1', workItemId: 'w1', startTime: base, endTime: base + 3_600_000, notes: '1h', deletedAt: null },
    { id: 's2', workItemId: 'w2', startTime: base + 3_600_000, endTime: base + 7_200_000, notes: '1h override', deletedAt: null },
    { id: 's3', workItemId: 'w3', startTime: base + 7_200_000, endTime: base + 9_000_000, notes: '30m non-billable', deletedAt: null },
  ];

  assert.equal(getEffectiveRate(workItems[0], clients[0]), 100);
  assert.equal(getEffectiveRate(workItems[1], clients[0]), 150);
  assert.equal(getEffectiveRate(workItems[2], clients[0]), 0);
  assert.equal(calculateBillableAmount(3_600_000, 150), 150);

  const report = buildTimesheetReport({
    clients,
    workItems,
    timeSlices,
    startMs: base,
    endMs: base + 10_000_000,
    now: base + 10_000_000,
  });

  assert.equal(report.totalRawMs, 9_000_000);
  assert.equal(report.billableMs, 7_200_000);
  assert.equal(report.nonBillableMs, 1_800_000);
  assert.equal(report.totalAmount, 250);
  assert.equal(report.byClient.length, 1);
  assert.equal(report.byItem.length, 3);
  assert.equal(formatDuration(report.totalRawMs), '02:30:00');
});

test('mergeDatasets performs LWW per-record merge and enforces exclusive active timer across devices', () => {
  const t1 = 1_700_000_000_000;
  const t2 = t1 + 600_000; // 10 min later
  const t3 = t2 + 300_000;

  const localData = {
    clients: [{ id: 'c1', name: 'Acme Old', updatedAt: t1, deletedAt: null }],
    workItems: [{ id: 'w1', name: 'Desktop Task', updatedAt: t1, deletedAt: null }],
    timeSlices: [
      { id: 's_desktop', workItemId: 'w1', startTime: t1, endTime: null, updatedAt: t1, deletedAt: null },
      { id: 's_deleted', workItemId: 'w1', startTime: t1 - 5000, endTime: t1, updatedAt: t2, deletedAt: t2 },
    ],
    settings: { currency: 'USD', gistId: 'my-gist', updatedAt: t1 },
  };

  const remoteData = {
    clients: [
      { id: 'c1', name: 'Acme Updated on iPhone', updatedAt: t2, deletedAt: null },
      { id: 'c2', name: 'Beta Client', updatedAt: t2, deletedAt: null },
    ],
    workItems: [{ id: 'w2', name: 'iPhone Task', updatedAt: t2, deletedAt: null }],
    timeSlices: [
      { id: 's_iphone', workItemId: 'w2', startTime: t2, endTime: null, updatedAt: t2, deletedAt: null },
      { id: 's_deleted', workItemId: 'w1', startTime: t1 - 5000, endTime: t1, updatedAt: t1, deletedAt: null },
    ],
    settings: { currency: 'EUR', updatedAt: t2 },
  };

  const merged = mergeDatasets(localData, remoteData, t3);

  // Clients merged by LWW
  const c1 = merged.clients.find((c) => c.id === 'c1');
  assert.equal(c1.name, 'Acme Updated on iPhone');
  assert.equal(merged.clients.length, 2);

  // Work items unioned
  assert.equal(merged.workItems.length, 2);

  // Deletion tombstone preserved
  const deletedSlice = merged.timeSlices.find((s) => s.id === 's_deleted');
  assert.equal(deletedSlice.deletedAt, t2);

  // Exclusive running timer invariant: newer iPhone timer stays active, older desktop timer auto-closed at t2
  const desktopSlice = merged.timeSlices.find((s) => s.id === 's_desktop');
  const iphoneSlice = merged.timeSlices.find((s) => s.id === 's_iphone');
  assert.equal(iphoneSlice.endTime, null);
  assert.equal(desktopSlice.endTime, t2);

  // Shared setting updated, local gistId preserved
  assert.equal(merged.settings.currency, 'EUR');
  assert.equal(merged.settings.gistId, 'my-gist');
});
