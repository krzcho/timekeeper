/**
 * Timer & Work Items view (Epiforge Grindstone main workspace).
 */
import {
  activeRecords,
  buildTimesheetReport,
  findActiveSlice,
  getDateRangePreset,
  getEffectiveRate,
  getSliceDurationMs,
} from '../domain.js';
import { icon } from '../icons.js';
import { escapeHtml, formatCurrency, formatDuration } from '../utils.js';

export function renderTimerView(state) {
  const now = Date.now();
  const clients = activeRecords(state.clients).filter((c) => !c.archived);
  const clientMap = new Map(activeRecords(state.clients).map((c) => [c.id, c]));
  const allWorkItems = activeRecords(state.workItems).filter((w) => !w.archived);
  const activeSlice = findActiveSlice(state.timeSlices);

  const todayRange = getDateRangePreset('today', { now, weekStartDay: state.settings.weekStartDay });
  const weekRange = getDateRangePreset('this-week', { now, weekStartDay: state.settings.weekStartDay });

  const todayReport = buildTimesheetReport({
    clients: state.clients,
    workItems: state.workItems,
    timeSlices: state.timeSlices,
    startMs: todayRange.startMs,
    endMs: todayRange.endMs,
    roundingMinutes: state.settings.roundingMinutes,
    now,
  });

  const weekReport = buildTimesheetReport({
    clients: state.clients,
    workItems: state.workItems,
    timeSlices: state.timeSlices,
    startMs: weekRange.startMs,
    endMs: weekRange.endMs,
    roundingMinutes: state.settings.roundingMinutes,
    now,
  });

  // Precompute Today & Total ms per work item
  const itemTodayMs = new Map();
  const itemTotalMs = new Map();
  for (const s of activeRecords(state.timeSlices)) {
    const dur = getSliceDurationMs(s, now);
    itemTotalMs.set(s.workItemId, (itemTotalMs.get(s.workItemId) || 0) + dur);
    if (s.startTime <= todayRange.endMs && (s.endTime === null || s.endTime >= todayRange.startMs)) {
      const clippedStart = Math.max(s.startTime, todayRange.startMs);
      const clippedEnd = Math.min(s.endTime === null ? now : s.endTime, todayRange.endMs);
      const tDur = Math.max(0, clippedEnd - clippedStart);
      itemTodayMs.set(s.workItemId, (itemTodayMs.get(s.workItemId) || 0) + tDur);
    }
  }

  // Filter work items
  const filterClient = state.ui.timerClientFilter || 'all';
  const search = (state.ui.timerSearch || '').trim().toLowerCase();
  const showCompleted = Boolean(state.ui.showCompletedItems);

  const visibleItems = allWorkItems
    .filter((w) => {
      if (!showCompleted && w.completed) return false;
      if (filterClient === 'unassigned' && w.clientId) return false;
      if (filterClient !== 'all' && filterClient !== 'unassigned' && w.clientId !== filterClient) return false;
      if (search) {
        const cName = w.clientId ? (clientMap.get(w.clientId)?.name || '').toLowerCase() : '';
        const haystack = `${w.name} ${w.project || ''} ${cName} ${(w.tags || []).join(' ')}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aRun = activeSlice && activeSlice.workItemId === a.id ? 1 : 0;
      const bRun = activeSlice && activeSlice.workItemId === b.id ? 1 : 0;
      if (aRun !== bRun) return bRun - aRun;
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

  const clientOptions = [
    '<option value="">Unassigned / Internal</option>',
    ...clients.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClient === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`),
  ].join('');

  const clientPills = [
    `<button type="button" class="pill ${filterClient === 'all' ? 'active' : ''}" data-action="filter-timer-client" data-id="all">All Clients</button>`,
    ...clients.map(
      (c) => `
      <button type="button" class="pill ${filterClient === c.id ? 'active' : ''}" data-action="filter-timer-client" data-id="${escapeHtml(c.id)}">
        <span class="color-dot" style="background:${escapeHtml(c.color)}"></span>
        ${escapeHtml(c.name)}
      </button>`
    ),
    `<button type="button" class="pill ${filterClient === 'unassigned' ? 'active' : ''}" data-action="filter-timer-client" data-id="unassigned">Unassigned</button>`,
  ].join('');

  const itemsHtml = visibleItems.length
    ? visibleItems
        .map((w) => {
          const client = w.clientId ? clientMap.get(w.clientId) : null;
          const color = client ? client.color : '#64748b';
          const isRunning = Boolean(activeSlice && activeSlice.workItemId === w.id);
          const todayMs = itemTodayMs.get(w.id) || 0;
          const totalMs = itemTotalMs.get(w.id) || 0;
          const rate = getEffectiveRate(w, client);

          let estHtml = '';
          if (w.estimateMinutes && w.estimateMinutes > 0) {
            const estMs = w.estimateMinutes * 60_000;
            const pct = Math.min(100, Math.round((totalMs / estMs) * 100));
            const over = totalMs > estMs;
            estHtml = `
              <div class="estimate-bar" title="Budget: ${formatDuration(totalMs, { includeSeconds: false })} / ${formatDuration(estMs, { includeSeconds: false })}">
                <div class="estimate-fill ${over ? 'over' : ''}" style="width:${pct}%"></div>
              </div>
            `;
          }

          return `
            <article class="work-item-card ${isRunning ? 'is-running' : ''} ${w.completed ? 'is-completed' : ''}" style="--item-color:${escapeHtml(color)}">
              <button
                type="button"
                class="play-toggle-btn ${isRunning ? 'running' : ''}"
                data-action="${isRunning ? 'stop-timer' : 'start-timer'}"
                data-id="${escapeHtml(w.id)}"
                title="${isRunning ? 'Stop Timer' : 'Start Timer (stops current timer)'}"
                aria-label="${isRunning ? 'Stop timer' : 'Start timer'} for ${escapeHtml(w.name)}"
              >
                ${icon(isRunning ? 'stop' : 'play', 18)}
              </button>

              <div class="work-item-body">
                <div class="work-item-top">
                  <span class="work-item-name">${escapeHtml(w.name)}</span>
                  ${
                    client
                      ? `<span class="badge"><span class="color-dot" style="background:${escapeHtml(client.color)}"></span>${escapeHtml(client.name)}</span>`
                      : '<span class="badge">Unassigned</span>'
                  }
                  ${w.project ? `<span class="badge">${escapeHtml(w.project)}</span>` : ''}
                  ${
                    w.billable
                      ? `<span class="badge badge-billable">${rate > 0 ? `${formatCurrency(rate, state.settings.currency)}/h` : 'Billable'}</span>`
                      : '<span class="badge">Non-billable</span>'
                  }
                </div>
                <div class="work-item-sub">
                  ${w.notes ? `<span>${escapeHtml(w.notes)}</span>` : ''}
                  ${(w.tags || []).map((t) => `<span class="badge">#${escapeHtml(t)}</span>`).join('')}
                </div>
                ${estHtml}
              </div>

              <div class="work-item-metrics">
                <div class="metric-main" ${isRunning ? `data-live-item-today="${escapeHtml(w.id)}" data-base-ms="${todayMs - getSliceDurationMs(activeSlice, now)}"` : ''}>
                  ${formatDuration(todayMs)}
                </div>
                <div class="metric-sub" ${isRunning ? `data-live-item-total="${escapeHtml(w.id)}" data-base-ms="${totalMs - getSliceDurationMs(activeSlice, now)}"` : ''}>
                  Total: ${formatDuration(totalMs, { includeSeconds: false })}
                </div>
              </div>

              <div class="work-item-actions">
                <button type="button" class="icon-btn" data-action="open-slice-modal" data-work-item-id="${escapeHtml(w.id)}" title="Add manual time slice">
                  ${icon('clock', 16)}
                </button>
                <button type="button" class="icon-btn" data-action="open-item-modal" data-id="${escapeHtml(w.id)}" title="Edit work item">
                  ${icon('edit', 16)}
                </button>
                <button type="button" class="icon-btn" data-action="toggle-item-complete" data-id="${escapeHtml(w.id)}" title="${w.completed ? 'Reopen work item' : 'Mark completed'}">
                  ${icon('check', 16)}
                </button>
              </div>
            </article>
          `;
        })
        .join('')
    : `
      <div class="empty-state">
        <h3>No work items match</h3>
        <p>Create a new work item above or press <strong>Ctrl+K</strong> to quick-start tracking.</p>
      </div>
    `;

  const completedCount = allWorkItems.filter((w) => w.completed).length;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Work Items & Stopwatch</h1>
        <p class="page-sub">Exclusive Grindstone-style timing — starting any item automatically stops the previous one.</p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn" data-action="open-slice-modal">${icon('clock', 16)} Log Time</button>
        <button type="button" class="btn btn-primary" data-action="open-item-modal">${icon('plus', 16)} New Work Item</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Today Tracked</div>
        <div class="kpi-value mono" data-live-today-total data-base-ms="${todayReport.totalRawMs - (activeSlice ? getSliceDurationMs(activeSlice, now) : 0)}">${formatDuration(todayReport.totalRawMs)}</div>
        <div class="kpi-sub">${todayReport.sliceCount} time slice${todayReport.sliceCount === 1 ? '' : 's'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Billable Today</div>
        <div class="kpi-value">${formatCurrency(todayReport.totalAmount, state.settings.currency)}</div>
        <div class="kpi-sub">${formatDuration(todayReport.billableMs, { includeSeconds: false })} billable</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">This Week</div>
        <div class="kpi-value mono">${formatDuration(weekReport.totalRawMs, { includeSeconds: false })}</div>
        <div class="kpi-sub">${formatCurrency(weekReport.totalAmount, state.settings.currency)} billable</div>
      </div>
    </div>

    <form id="quick-create-form" class="quick-add-bar">
      <input
        type="text"
        name="name"
        class="input"
        placeholder="Quick add work item & start timing (e.g. Q4 Tax Review)…"
        autocomplete="off"
      />
      <select name="clientId" class="select" aria-label="Client for quick work item">
        ${clientOptions}
      </select>
      <button type="submit" class="btn btn-primary">${icon('play', 14)} Add &amp; Start</button>
    </form>

    <div class="pill-bar">
      ${clientPills}
      <input
        type="search"
        class="input"
        style="max-width:220px;margin-left:auto;min-height:34px;padding:5px 10px;"
        placeholder="Filter work items…"
        value="${escapeHtml(state.ui.timerSearch || '')}"
        data-input="timer-search"
      />
    </div>

    <div class="work-item-list">
      ${itemsHtml}
    </div>

    ${
      completedCount > 0
        ? `
      <div style="margin-top:16px;text-align:center;">
        <button type="button" class="btn btn-sm" data-action="toggle-show-completed">
          ${showCompleted ? 'Hide' : 'Show'} ${completedCount} completed work item${completedCount === 1 ? '' : 's'}
        </button>
      </div>`
        : ''
    }
  `;
}
