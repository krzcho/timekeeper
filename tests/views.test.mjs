import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal localStorage stub for rendering Settings view in Node
globalThis.localStorage = {
  getItem: () => '',
  setItem: () => {},
  removeItem: () => {},
};

const { DEFAULT_SETTINGS } = await import('../src/domain.js');
const { APP_VERSION } = await import('../src/version.js');
const { renderTimerView } = await import('../src/views/timerView.js');
const { renderSlicesView } = await import('../src/views/slicesView.js');
const { renderClientsView } = await import('../src/views/clientsView.js');
const { renderReportsView } = await import('../src/views/reportsView.js');
const { renderSettingsView } = await import('../src/views/settingsView.js');
const {
  renderQuickSwitchModal,
  renderWorkItemModal,
  renderClientModal,
  renderSliceModal,
  renderSplitSliceModal,
  renderAwayModal,
} = await import('../src/views/modals.js');

test('all views and modals render cleanly without runtime errors', () => {
  const now = Date.now();
  const state = {
    clients: [
      { id: 'c1', name: 'Acme Corp', color: '#4f46e5', defaultRate: 120, notes: 'Net 30', archived: false, deletedAt: null },
    ],
    workItems: [
      {
        id: 'w1',
        clientId: 'c1',
        name: 'Client Portal',
        project: 'Web',
        billable: true,
        hourlyRate: null,
        tags: ['frontend'],
        notes: 'Main dashboard',
        estimateMinutes: 120,
        completed: false,
        archived: false,
        deletedAt: null,
      },
    ],
    timeSlices: [
      {
        id: 's1',
        workItemId: 'w1',
        startTime: now - 1_800_000,
        endTime: null,
        notes: 'Working on layout',
        deletedAt: null,
      },
    ],
    settings: { ...DEFAULT_SETTINGS },
    syncMeta: { lastSyncedAt: null, lastSyncError: null, dirty: false, syncing: false },
    ui: {},
  };

  const outputs = [
    ['timerView', renderTimerView(state), 'Client Portal'],
    ['slicesView', renderSlicesView(state), 'Working on layout'],
    ['clientsView', renderClientsView(state), 'Acme Corp'],
    ['reportsView', renderReportsView(state), 'Timesheet Reports'],
    ['settingsView', renderSettingsView(state), `v${APP_VERSION}`],
    ['quickSwitch', renderQuickSwitchModal(state, 'por'), 'Client Portal'],
    ['workItemModal', renderWorkItemModal(state, 'w1'), 'Edit Work Item'],
    ['clientModal', renderClientModal(state, 'c1'), 'Edit Client'],
    ['sliceModal', renderSliceModal(state, { sliceId: 's1' }), 'Edit Time Slice'],
    ['splitModal', renderSplitSliceModal(state, 's1'), 'Split Time Slice'],
    ['awayModal', renderAwayModal(state, { idleSince: now - 900_000, awayMs: 900_000 }), 'Away Time Detected'],
  ];

  for (const [name, html, expected] of outputs) {
    assert.ok(typeof html === 'string' && html.includes(expected), `${name} did not render expected text "${expected}"`);
    assert.ok(!/name="id"/.test(html), `${name} must not contain name="id" (shadows HTMLFormElement.id)`);
  }
});
