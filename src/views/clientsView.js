/**
 * Clients & Billing Properties view.
 */
import { activeRecords, calculateBillableAmount, getEffectiveRate, getSliceDurationMs } from '../domain.js';
import { icon } from '../icons.js';
import { escapeHtml, formatCurrency, formatDuration } from '../utils.js';

export function renderClientsView(state) {
  const now = Date.now();
  const showArchived = Boolean(state.ui.showArchivedClients);
  const allClients = activeRecords(state.clients);
  const clients = allClients
    .filter((c) => (showArchived ? true : !c.archived))
    .sort((a, b) => a.name.localeCompare(b.name));

  const workItems = activeRecords(state.workItems);
  const slices = activeRecords(state.timeSlices);

  // Aggregate per-client totals
  const statsMap = new Map();
  for (const c of allClients) {
    statsMap.set(c.id, { itemCount: 0, totalMs: 0, amount: 0 });
  }
  const itemMap = new Map();
  for (const w of workItems) {
    itemMap.set(w.id, w);
    if (w.clientId && statsMap.has(w.clientId)) {
      statsMap.get(w.clientId).itemCount += 1;
    }
  }
  const clientMap = new Map(allClients.map((c) => [c.id, c]));
  for (const s of slices) {
    const item = itemMap.get(s.workItemId);
    if (!item || !item.clientId || !statsMap.has(item.clientId)) continue;
    const client = clientMap.get(item.clientId);
    const dur = getSliceDurationMs(s, now);
    const rate = getEffectiveRate(item, client);
    const st = statsMap.get(item.clientId);
    st.totalMs += dur;
    if (item.billable) st.amount += calculateBillableAmount(dur, rate);
  }

  const archivedCount = allClients.filter((c) => c.archived).length;

  const cardsHtml = clients.length
    ? clients
        .map((c) => {
          const st = statsMap.get(c.id) || { itemCount: 0, totalMs: 0, amount: 0 };
          return `
            <article class="client-card" style="--client-color:${escapeHtml(c.color)}">
              <div class="client-card-head">
                <div>
                  <div class="client-name">
                    ${escapeHtml(c.name)}
                    ${c.archived ? '<span class="badge" style="margin-left:6px;">Archived</span>' : ''}
                  </div>
                  <div class="field-hint">${c.defaultRate > 0 ? `${formatCurrency(c.defaultRate, state.settings.currency)} / hr default` : 'No default hourly rate'}</div>
                </div>
                <div style="display:flex;gap:2px;">
                  <button type="button" class="icon-btn" data-action="open-client-modal" data-id="${escapeHtml(c.id)}" title="Edit client">
                    ${icon('edit', 16)}
                  </button>
                  <button type="button" class="icon-btn danger" data-action="delete-client" data-id="${escapeHtml(c.id)}" title="Delete client">
                    ${icon('trash', 16)}
                  </button>
                </div>
              </div>

              ${c.notes ? `<div class="slice-notes">${escapeHtml(c.notes)}</div>` : ''}

              <div class="client-stats">
                <div>
                  <div class="client-stat-label">Work Items</div>
                  <div class="client-stat-val">${st.itemCount}</div>
                </div>
                <div>
                  <div class="client-stat-label">Tracked</div>
                  <div class="client-stat-val mono">${formatDuration(st.totalMs, { includeSeconds: false })}</div>
                </div>
                <div>
                  <div class="client-stat-label">Billable</div>
                  <div class="client-stat-val">${formatCurrency(st.amount, state.settings.currency)}</div>
                </div>
              </div>

              <div style="display:flex;gap:8px;">
                <button type="button" class="btn btn-sm" style="flex:1;" data-action="jump-client-timer" data-id="${escapeHtml(c.id)}">
                  View Work Items
                </button>
                <button type="button" class="btn btn-sm" style="flex:1;" data-action="jump-client-report" data-id="${escapeHtml(c.id)}">
                  Timesheet
                </button>
              </div>
            </article>
          `;
        })
        .join('')
    : `
      <div class="empty-state" style="grid-column:1/-1;">
        <h3>No clients added yet</h3>
        <p>Add clients with default hourly rates and colors to organize your timesheets.</p>
      </div>
    `;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Clients</h1>
        <p class="page-sub">Manage client rates, colors, and billing metadata.</p>
      </div>
      <div class="header-actions">
        ${
          archivedCount > 0
            ? `<button type="button" class="btn" data-action="toggle-archived-clients">${showArchived ? 'Hide' : 'Show'} Archived (${archivedCount})</button>`
            : ''
        }
        <button type="button" class="btn btn-primary" data-action="open-client-modal">${icon('plus', 16)} New Client</button>
      </div>
    </div>

    <div class="clients-grid">
      ${cardsHtml}
    </div>
  `;
}
