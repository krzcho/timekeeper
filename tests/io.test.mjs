import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDetailedSlicesCsv,
  buildSummaryCsv,
  importGrindstoneCsv,
  parseCsv,
  parseJsonBackup,
} from '../src/io.js';
import { buildTimesheetReport } from '../src/domain.js';

test('parseCsv handles quoted commas, escaped quotes, and multiline notes', () => {
  const csv = 'Work Item,Client,Notes\r\n"Design, Review","Acme ""HQ""","Line 1\nLine 2"\r\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], ['Design, Review', 'Acme "HQ"', 'Line 1\nLine 2']);
});

test('importGrindstoneCsv imports clients, work items, and deduplicates repeated imports', () => {
  const grindstoneCsv = [
    'Client,Work Item,Project,Start,End,Notes,Rate',
    'Acme Corp,Database Migration,Infra,2026-12-01T09:00:00Z,2026-12-01T10:30:00Z,"Migrated prod tables, verified",150',
    'Acme Corp,Database Migration,Infra,2026-12-01T13:00:00Z,2026-12-01T14:00:00Z,Post-deploy checks,150',
  ].join('\n');

  const empty = { clients: [], workItems: [], timeSlices: [], settings: {} };
  const firstRun = importGrindstoneCsv(grindstoneCsv, empty);

  assert.equal(firstRun.stats.addedClients, 1);
  assert.equal(firstRun.stats.addedItems, 1);
  assert.equal(firstRun.stats.addedSlices, 2);
  assert.equal(firstRun.stats.skippedRows, 0);

  // Re-importing the exact same Grindstone export skips duplicates cleanly
  const secondRun = importGrindstoneCsv(grindstoneCsv, firstRun.data);
  assert.equal(secondRun.stats.addedSlices, 0);
  assert.equal(secondRun.stats.skippedRows, 2);
});

test('CSV exports emit UTF-8 BOM and valid parseable CSV rows', () => {
  const base = new Date('2026-12-07T10:00:00Z').getTime();
  const report = buildTimesheetReport({
    clients: [{ id: 'c1', name: 'Client, Inc.', color: '#4f46e5', defaultRate: 120, deletedAt: null }],
    workItems: [{ id: 'w1', clientId: 'c1', name: 'Audit', project: 'Q4', billable: true, hourlyRate: null, deletedAt: null }],
    timeSlices: [{ id: 's1', workItemId: 'w1', startTime: base, endTime: base + 3_600_000, notes: 'Checked "all" logs', deletedAt: null }],
    startMs: base - 1000,
    endMs: base + 7_200_000,
    now: base + 7_200_000,
  });

  const detailed = buildDetailedSlicesCsv(report, 'USD');
  assert.ok(detailed.startsWith('\uFEFF'));
  const detailedRows = parseCsv(detailed);
  assert.equal(detailedRows.length, 2);
  assert.equal(detailedRows[1][1], 'Client, Inc.');
  assert.equal(detailedRows[1][12], 'Checked "all" logs');

  const summary = buildSummaryCsv(report, 'USD');
  const summaryRows = parseCsv(summary);
  assert.equal(summaryRows.length, 2);
  assert.equal(summaryRows[1][5], '1.00');
  assert.equal(summaryRows[1][8], '120.00');
});

test('parseJsonBackup validates structure', () => {
  assert.throws(() => parseJsonBackup('{"foo": 1}'));
  const valid = parseJsonBackup('{"clients":[],"workItems":[],"timeSlices":[]}');
  assert.deepEqual(valid.clients, []);
});
