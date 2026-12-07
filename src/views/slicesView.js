/**
 * Time Slices timeline view (grouped by Day with inline edit, split, and manual logging).
 */
import { activeRecords, calculateBillableAmount, getEffectiveRate, getSliceDurationMs } from '../domain.js';
import { icon } from '../icons.js';
import {
  escapeHtml,
  formatCurrency,
  formatDateHeading,
  formatDuration,
  formatTimeShort,
  toLocalDateKey,
} from '../utils.js';

export function renderSlicesView(state) {
  const now = Date.now();
  const clients = activeRecords(state.clients);
  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const itemMap = new Map(activeRecords(state.workItems).map((w) => [w.id, w]));

  const search = (state.ui.slicesSearch || '').trim().toLowerCase();
  const clientFilter = state.ui.slicesClientFilter || 'all';

  const slices = activeRecords(state.timeSlices)
    .filter((s) => {
      const item = itemMap.get(s.workItemId);
      if (!item) return false;
      if (clientFilter === 'unassigned' && item.clientId) return false;
      if (clientFilter !== 'all' && clientFilter !== 'unassigned' && item.clientId !== clientFilter) return false;
      if (search) {
        const cName = item.clientId ? clientMap.get(item.clientId)?.name || '' : '';
        const text = `${item.name} ${item.project || ''} ${cName} ${s.notes || ''}`.toLowerCase();
        if (!text.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => b.startTime - a.startTime);

  // Group by local day
  const groups = new Map();
  for (const s of slices) {
    const key = toLocalDateKey(s.startTime);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  const clientOptions = [
    `<option value="all" ${clientFilter === 'all' ? 'selected' : ''}>All Clients</option>`,
    ...clients.map(
      (c) => `<option value="${escapeHtml(c.id)}" ${clientFilter === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
    ),
    `<option value="unassigned" ${clientFilter === 'unassigned' ? 'selected' : ''}>Unassigned</option>`,
  ].join('');

  const groupsHtml = groups.size
    ? [...groups.entries()]
        .map(([dateKey, daySlices]) => {
          const dayTotalMs = daySlices.reduce((sum, s) => sum + getSliceDurationMs(s, now), 0);
          const rowsHtml = daySlices
            .map((s) => {
              const item = itemMap.get(s.workItemId);
              const client = item?.clientId ? clientMap.get(item.clientId) : null;
              const color = client ? client.color : '#64748b';
              const durMs = getSliceDurationMs(s, now);
              const rate = getEffectiveRate(item, client);
              const amount = item.billable ? calculateBillableAmount(durMs, rate) : 0;
              const isRunning = s.endTime === null;

              return `
                <div class="slice-row" style="--item-color:${escapeHtml(color)}">
                  <div class="slice-main">
                    <div class="slice-title">
                      <span>${escapeHtml(item.name)}</span>
                      ${
                        client
                          ? `<span class="badge"><span class="color-dot" style="background:${escapeHtml(client.color)}"></span>${escapeHtml(client.name)}</span>`
                          : '<span class="badge">Unassigned</span>'
                      }
                      ${isRunning ? '<span class="badge badge-billable">Running</span>' : ''}
                    </div>
                    ${s.notes ? `<div class="slice-notes">${escapeHtml(s.notes)}</div>` : ''}
                  </div>

                  <div class="slice-time">
                    <div class="slice-dur" ${isRunning ? `data-live-slice="${escapeHtml(s.id)}"` : ''}>
                      ${formatDuration(durMs)}
                    </div>
                    <div class="slice-range">
                      ${formatTimeShort(s.startTime)} – ${formatTimeShort(s.endTime)}
                      ${amount > 0 ? ` · ${formatCurrency(amount, state.settings.currency)}` : ''}
                    </div>
                  </div>

                  <div class="slice-actions">
                    <button type="button" class="icon-btn" data-action="open-split-modal" data-id="${escapeHtml(s.id)}" title="Split time slice">
                      ${icon('split', 16)}
                    </button>
                    <button type="button" class="icon-btn" data-action="open-slice-modal" data-id="${escapeHtml(s.id)}" title="Edit time slice">
                      ${icon('edit', 16)}
                    </button>
                    <button type="button" class="icon-btn danger" data-action="delete-slice" data-id="${escapeHtml(s.id)}" title="Delete time slice">
                      ${icon('trash', 16)}
                    </button>
                  </div>
                </div>
              `;
            })
            .join('');

          return `
            <section class="day-group">
              <div class="day-header">
                <span>${escapeHtml(formatDateHeading(dateKey))}</span>
                <span class="mono">${formatDuration(dayTotalMs)}</span>
              </div>
              <div class="slice-list">${rowsHtml}</div>
            </section>
          `;
        })
        .join('')
    : `
      <div class="empty-state">
        <h3>No time slices yet</h3>
        <p>Start a timer on any Work Item or click <strong>Add Manual Slice</strong> to log hours.</p>
      </div>
    `;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Time Slices</h1>
        <p class="page-sub">Granular start/end blocks — edit timestamps, add notes, or split slices anytime.</p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-primary" data-action="open-slice-modal">${icon('plus', 16)} Add Manual Slice</button>
      </div>
    </div>

    <div class="quick-add-bar" style="margin-bottom:18px;">
      <input
        type="search"
        class="input"
        placeholder="Search time slices by work item, client, or notes…"
        value="${escapeHtml(state.ui.slicesSearch || '')}"
        data-input="slices-search"
      />
      <select class="select" data-change="slices-client-filter" aria-label="Filter slices by client">
        ${clientOptions}
      </select>
    </div>

    ${groupsHtml}
  `;
}
