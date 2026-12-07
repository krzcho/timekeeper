/**
 * Modals & Grindstone Quick-Switch Command Palette (Ctrl+K / Cmd+K).
 */
import { activeRecords, getSliceDurationMs } from '../domain.js';
import { icon } from '../icons.js';
import {
  CLIENT_COLORS,
  escapeHtml,
  formatDuration,
  formatTimeShort,
  toLocalDateTimeInput,
} from '../utils.js';

export function renderQuickSwitchModal(state, query = '') {
  const q = query.trim().toLowerCase();
  const clients = activeRecords(state.clients).filter((c) => !c.archived);
  const clientMap = new Map(activeRecords(state.clients).map((c) => [c.id, c]));
  const items = activeRecords(state.workItems).filter((w) => !w.archived);

  const matches = items
    .filter((w) => {
      if (!q) return !w.completed;
      const cName = w.clientId ? clientMap.get(w.clientId)?.name || '' : '';
      return `${w.name} ${w.project || ''} ${cName} ${(w.tags || []).join(' ')}`.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 12);

  const exactExists = q && items.some((w) => w.name.trim().toLowerCase() === q);

  const rowsHtml = matches
    .map((w, idx) => {
      const client = w.clientId ? clientMap.get(w.clientId) : null;
      return `
        <button type="button" class="qs-row ${idx === 0 ? 'selected' : ''}" data-action="qs-start-item" data-id="${escapeHtml(w.id)}">
          <span style="display:flex;align-items:center;gap:9px;min-width:0;">
            <span class="color-dot" style="background:${escapeHtml(client ? client.color : '#64748b')}"></span>
            <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(w.name)}</span>
            ${client ? `<span class="badge">${escapeHtml(client.name)}</span>` : ''}
          </span>
          <span style="color:var(--accent);font-size:12px;font-weight:600;flex-shrink:0;">Start ${icon('play', 12)}</span>
        </button>
      `;
    })
    .join('');

  const createRow =
    query.trim() && !exactExists
      ? `
      <div class="qs-row-create">
        <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;">
          <select id="qs-new-client" class="select" style="max-width:190px;min-height:34px;padding:4px 8px;">
            <option value="">Unassigned client</option>
            ${clients.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-action="qs-create-and-start">
            ${icon('plus', 14)} Create &amp; Start "${escapeHtml(query.trim())}"
          </button>
        </div>
      </div>`
      : '';

  return `
    <div class="modal-card qs-modal" role="dialog" aria-modal="true" aria-label="Quick Switch Work Item">
      <div class="qs-search-wrap">
        ${icon('bolt', 18)}
        <input
          id="qs-input"
          type="text"
          class="qs-search-input"
          placeholder="Jump to work item or type a new name to create & start…"
          value="${escapeHtml(query)}"
          autocomplete="off"
        />
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
      </div>
      <div class="qs-results" id="qs-results-body">
        ${rowsHtml || (!createRow ? '<div class="field-hint" style="padding:16px;text-align:center;">Type a work item name to create and start timing.</div>' : '')}
        ${createRow}
      </div>
    </div>
  `;
}

export function renderWorkItemModal(state, workItemId = null) {
  const item = workItemId ? activeRecords(state.workItems).find((w) => w.id === workItemId) : null;
  const clients = activeRecords(state.clients).filter((c) => !c.archived || (item && item.clientId === c.id));

  return `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="${item ? 'Edit Work Item' : 'New Work Item'}">
      <div class="modal-header">
        <h2 class="modal-title">${item ? 'Edit Work Item' : 'New Work Item'}</h2>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
      </div>

      <form id="work-item-form">
        <input type="hidden" name="recordId" value="${escapeHtml(item?.id || '')}" />

        <div class="field">
          <label for="wi-name">Work Item Name *</label>
          <input id="wi-name" name="name" type="text" class="input" required placeholder="e.g. Monthly Retainer Maintenance" value="${escapeHtml(item?.name || '')}" />
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="wi-client">Client</label>
            <select id="wi-client" name="clientId" class="select">
              <option value="">Unassigned / Internal</option>
              ${clients
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}" ${item?.clientId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="wi-project">Project / Category</label>
            <input id="wi-project" name="project" type="text" class="input" placeholder="e.g. Q4 Sprint" value="${escapeHtml(item?.project || '')}" />
          </div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="wi-rate">Hourly Rate Override (${escapeHtml(state.settings.currency)})</label>
            <input id="wi-rate" name="hourlyRate" type="number" step="0.01" min="0" class="input" placeholder="Leave blank to use Client rate" value="${item?.hourlyRate !== null && item?.hourlyRate !== undefined ? escapeHtml(item.hourlyRate) : ''}" />
          </div>
          <div class="field">
            <label for="wi-est">Estimate / Budget (minutes)</label>
            <input id="wi-est" name="estimateMinutes" type="number" min="0" step="15" class="input" placeholder="e.g. 240 (4h)" value="${item?.estimateMinutes ? escapeHtml(item.estimateMinutes) : ''}" />
          </div>
        </div>

        <div class="field">
          <label for="wi-tags">Tags (comma-separated)</label>
          <input id="wi-tags" name="tags" type="text" class="input" placeholder="design, urgent, support" value="${escapeHtml((item?.tags || []).join(', '))}" />
        </div>

        <div class="field">
          <label for="wi-notes">Notes</label>
          <textarea id="wi-notes" name="notes" class="textarea" placeholder="Scope, ticket link, or billing reference…">${escapeHtml(item?.notes || '')}</textarea>
        </div>

        <div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:6px;">
          <label class="checkbox-row">
            <input type="checkbox" name="billable" ${item ? (item.billable ? 'checked' : '') : 'checked'} />
            <span>Billable</span>
          </label>
          ${
            !item
              ? `<label class="checkbox-row">
                   <input type="checkbox" name="startImmediately" />
                   <span>Start timer right away</span>
                 </label>`
              : ''
          }
        </div>

        <div class="modal-footer">
          ${
            item
              ? `<button type="button" class="btn btn-danger" style="margin-right:auto;" data-action="delete-work-item" data-id="${escapeHtml(item.id)}">Delete</button>`
              : ''
          }
          <button type="button" class="btn" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${item ? 'Save Changes' : 'Create Work Item'}</button>
        </div>
      </form>
    </div>
  `;
}

export function renderClientModal(state, clientId = null) {
  const client = clientId ? activeRecords(state.clients).find((c) => c.id === clientId) : null;
  const chosenColor = client?.color || CLIENT_COLORS[activeRecords(state.clients).length % CLIENT_COLORS.length];

  return `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="${client ? 'Edit Client' : 'New Client'}">
      <div class="modal-header">
        <h2 class="modal-title">${client ? 'Edit Client' : 'New Client'}</h2>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
      </div>

      <form id="client-form">
        <input type="hidden" name="recordId" value="${escapeHtml(client?.id || '')}" />
        <input type="hidden" name="color" id="client-color-input" value="${escapeHtml(chosenColor)}" />

        <div class="field">
          <label for="cl-name">Client Name *</label>
          <input id="cl-name" name="name" type="text" class="input" required placeholder="e.g. Acme Corp" value="${escapeHtml(client?.name || '')}" />
        </div>

        <div class="field">
          <label for="cl-rate">Default Hourly Rate (${escapeHtml(state.settings.currency)})</label>
          <input id="cl-rate" name="defaultRate" type="number" step="0.01" min="0" class="input" placeholder="e.g. 125" value="${client?.defaultRate !== undefined ? escapeHtml(client.defaultRate) : ''}" />
        </div>

        <div class="field">
          <label>Color Tag</label>
          <div class="swatch-grid">
            ${CLIENT_COLORS.map(
              (col) => `
              <button
                type="button"
                class="swatch-btn ${col === chosenColor ? 'selected' : ''}"
                style="background:${col}"
                data-action="pick-client-color"
                data-color="${col}"
                aria-label="Pick color ${col}"
              ></button>`
            ).join('')}
          </div>
        </div>

        <div class="field">
          <label for="cl-notes">Billing Notes / PO Info</label>
          <textarea id="cl-notes" name="notes" class="textarea" placeholder="Billing contact, payment terms, PO number…">${escapeHtml(client?.notes || '')}</textarea>
        </div>

        ${
          client
            ? `<label class="checkbox-row">
                 <input type="checkbox" name="archived" ${client.archived ? 'checked' : ''} />
                 <span>Archive client (hides from active filters)</span>
               </label>`
            : ''
        }

        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${client ? 'Save Client' : 'Add Client'}</button>
        </div>
      </form>
    </div>
  `;
}

export function renderSliceModal(state, { sliceId = null, defaultWorkItemId = null } = {}) {
  const slice = sliceId ? activeRecords(state.timeSlices).find((s) => s.id === sliceId) : null;
  const clients = new Map(activeRecords(state.clients).map((c) => [c.id, c]));
  const items = activeRecords(state.workItems).filter((w) => !w.archived || (slice && slice.workItemId === w.id));

  const now = Date.now();
  const defaultEnd = slice ? slice.endTime : now;
  const defaultStart = slice ? slice.startTime : now - 30 * 60_000;
  const selectedItemId = slice?.workItemId || defaultWorkItemId || items[0]?.id || '';
  const isRunning = Boolean(slice && slice.endTime === null);

  return `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="${slice ? 'Edit Time Slice' : 'Add Manual Time Slice'}">
      <div class="modal-header">
        <h2 class="modal-title">${slice ? 'Edit Time Slice' : 'Add Manual Time Slice'}</h2>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
      </div>

      <form id="slice-form">
        <input type="hidden" name="recordId" value="${escapeHtml(slice?.id || '')}" />

        <div class="field">
          <label for="sl-item">Work Item *</label>
          <select id="sl-item" name="workItemId" class="select" required>
            ${items
              .map((w) => {
                const c = w.clientId ? clients.get(w.clientId) : null;
                return `<option value="${escapeHtml(w.id)}" ${w.id === selectedItemId ? 'selected' : ''}>${escapeHtml(w.name)}${c ? ` (${escapeHtml(c.name)})` : ''}</option>`;
              })
              .join('')}
          </select>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="sl-start">Start Time *</label>
            <input id="sl-start" name="startTime" type="datetime-local" class="input" required value="${escapeHtml(toLocalDateTimeInput(defaultStart))}" />
          </div>
          <div class="field">
            <label for="sl-end">End Time ${isRunning ? '(currently running)' : '*'}</label>
            <input id="sl-end" name="endTime" type="datetime-local" class="input" ${isRunning ? '' : 'required'} value="${isRunning ? '' : escapeHtml(toLocalDateTimeInput(defaultEnd))}" />
          </div>
        </div>

        <div class="field">
          <label for="sl-quick-dur">Quick Duration Helper (optional — sets End Time from Start)</label>
          <div style="display:flex;gap:8px;">
            <input id="sl-quick-dur" type="text" class="input" placeholder="e.g. 1h 30m, 1.5h, 45m, 0:45" />
            <button type="button" class="btn" data-action="apply-quick-duration">Apply</button>
          </div>
        </div>

        <div class="field">
          <label for="sl-notes">Slice Notes</label>
          <textarea id="sl-notes" name="notes" class="textarea" placeholder="What was accomplished during this time slice?">${escapeHtml(slice?.notes || '')}</textarea>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${slice ? 'Save Slice' : 'Add Time Slice'}</button>
        </div>
      </form>
    </div>
  `;
}

export function renderSplitSliceModal(state, sliceId) {
  const slice = activeRecords(state.timeSlices).find((s) => s.id === sliceId);
  if (!slice) return '';
  const now = Date.now();
  const effectiveEnd = slice.endTime === null ? now : slice.endTime;
  const midpoint = Math.round((slice.startTime + effectiveEnd) / 2);
  const clients = new Map(activeRecords(state.clients).map((c) => [c.id, c]));
  const items = activeRecords(state.workItems).filter((w) => !w.archived);
  const currentItem = items.find((w) => w.id === slice.workItemId);

  return `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="Split Time Slice">
      <div class="modal-header">
        <h2 class="modal-title">Split Time Slice</h2>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
      </div>

      <p class="field-hint" style="margin-top:0;">
        Splitting <strong>${escapeHtml(currentItem?.name || 'Work Item')}</strong>
        (${formatTimeShort(slice.startTime)} – ${formatTimeShort(slice.endTime)}, ${formatDuration(getSliceDurationMs(slice, now))}).
      </p>

      <form id="split-slice-form">
        <input type="hidden" name="sliceId" value="${escapeHtml(slice.id)}" />

        <div class="field">
          <label for="sp-at">Split At Time *</label>
          <input id="sp-at" name="splitAt" type="datetime-local" class="input" required value="${escapeHtml(toLocalDateTimeInput(midpoint))}" />
        </div>

        <div class="field">
          <label for="sp-item">Assign Second Slice To</label>
          <select id="sp-item" name="secondWorkItemId" class="select">
            ${items
              .map((w) => {
                const c = w.clientId ? clients.get(w.clientId) : null;
                return `<option value="${escapeHtml(w.id)}" ${w.id === slice.workItemId ? 'selected' : ''}>${escapeHtml(w.name)}${c ? ` (${escapeHtml(c.name)})` : ''}</option>`;
              })
              .join('')}
          </select>
        </div>

        <div class="field">
          <label for="sp-notes">Notes for Second Slice</label>
          <input id="sp-notes" name="secondNotes" type="text" class="input" value="${escapeHtml(slice.notes || '')}" />
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${icon('split', 15)} Split Slice</button>
        </div>
      </form>
    </div>
  `;
}

export function renderAwayModal(state, { idleSince, awayMs }) {
  const active = activeRecords(state.timeSlices).find((s) => s.endTime === null);
  const currentItem = active ? activeRecords(state.workItems).find((w) => w.id === active.workItemId) : null;
  const clients = new Map(activeRecords(state.clients).map((c) => [c.id, c]));
  const items = activeRecords(state.workItems).filter((w) => !w.archived && !w.completed);

  return `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="Away Time Detected">
      <div class="modal-header">
        <h2 class="modal-title">Welcome Back — Away Time Detected</h2>
        <button type="button" class="icon-btn" data-action="away-keep" aria-label="Keep time">${icon('close', 18)}</button>
      </div>

      <p style="margin-top:0;">
        You were away for <strong class="mono">${formatDuration(awayMs, { includeSeconds: false })}</strong>
        (since ${formatTimeShort(idleSince)}) while timing <strong>${escapeHtml(currentItem?.name || 'current item')}</strong>.
        What would you like to do with this time?
      </p>

      <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;">
        <button type="button" class="btn btn-primary" data-action="away-keep">
          Keep Away Time on "${escapeHtml(currentItem?.name || 'Current Item')}"
        </button>
        <button type="button" class="btn" data-action="away-discard-continue" data-idle-since="${idleSince}">
          Discard Away Gap &amp; Resume Timing Now
        </button>
        <button type="button" class="btn btn-danger" data-action="away-discard-stop" data-idle-since="${idleSince}">
          Discard Away Time &amp; Stop Timer
        </button>
      </div>

      <div class="info-box">
        <strong>Or reassign away time to another work item:</strong>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <select id="away-reassign-item" class="select">
            ${items
              .map((w) => {
                const c = w.clientId ? clients.get(w.clientId) : null;
                return `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}${c ? ` (${escapeHtml(c.name)})` : ''}</option>`;
              })
              .join('')}
          </select>
          <button type="button" class="btn btn-sm" data-action="away-reassign" data-idle-since="${idleSince}">Reassign</button>
        </div>
      </div>
    </div>
  `;
}
