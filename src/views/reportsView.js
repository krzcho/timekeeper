/**
 * Timesheet Reports, Visual Breakdown & Export view (CSV / Printable PDF).
 */
import { activeRecords, buildTimesheetReport, getDateRangePreset } from '../domain.js';
import { icon } from '../icons.js';
import { escapeHtml, formatCurrency, formatDecimalHours, formatDuration } from '../utils.js';

export function resolveReportRange(state, now = Date.now()) {
  const preset = state.ui.reportPreset || 'this-week';
  if (preset === 'custom') {
    const s = state.ui.reportCustomStart ? new Date(`${state.ui.reportCustomStart}T00:00:00`).getTime() : 0;
    const e = state.ui.reportCustomEnd ? new Date(`${state.ui.reportCustomEnd}T23:59:59.999`).getTime() : Number.MAX_SAFE_INTEGER;
    return {
      startMs: Number.isNaN(s) ? 0 : s,
      endMs: Number.isNaN(e) ? Number.MAX_SAFE_INTEGER : e,
      label: 'Custom Range',
    };
  }
  return getDateRangePreset(preset, { now, weekStartDay: state.settings.weekStartDay });
}

function renderDailyChartSvg(byDay) {
  if (!byDay || byDay.length === 0) {
    return '<div class="empty-state" style="padding:24px;">No hours logged in this date range.</div>';
  }
  const days = byDay.slice(-14); // Show up to 14 days cleanly
  const maxHours = Math.max(1, ...days.map((d) => d.roundedMs / 3_600_000));
  const chartW = Math.max(360, days.length * 46);
  const chartH = 180;
  const padTop = 22;
  const padBottom = 34;
  const usableH = chartH - padTop - padBottom;
  const barW = Math.min(28, Math.floor((chartW - 24) / days.length) - 10);

  const bars = days
    .map((d, idx) => {
      const hours = d.roundedMs / 3_600_000;
      const billHours = d.billableMs / 3_600_000;
      const h = Math.max(3, Math.round((hours / maxHours) * usableH));
      const bh = Math.round((billHours / maxHours) * usableH);
      const step = (chartW - 24) / days.length;
      const x = Math.round(12 + idx * step + (step - barW) / 2);
      const y = padTop + usableH - h;
      const by = padTop + usableH - bh;
      const shortDate = d.dateKey.slice(5); // MM-DD

      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="var(--border-strong)" />
          ${bh > 0 ? `<rect x="${x}" y="${by}" width="${barW}" height="${bh}" rx="4" fill="var(--accent)" />` : ''}
          <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${hours.toFixed(1)}h</text>
          <text x="${x + barW / 2}" y="${chartH - 12}" text-anchor="middle" font-size="10.5" fill="var(--text-faint)">${escapeHtml(shortDate)}</text>
        </g>
      `;
    })
    .join('');

  return `
    <div class="chart-wrap">
      <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" height="185" role="img" aria-label="Daily tracked hours bar chart">
        <line x1="8" y1="${padTop + usableH}" x2="${chartW - 8}" y2="${padTop + usableH}" stroke="var(--border)" stroke-width="1" />
        ${bars}
      </svg>
    </div>
  `;
}

export function renderReportsView(state) {
  const now = Date.now();
  const range = resolveReportRange(state, now);
  const clients = activeRecords(state.clients).sort((a, b) => a.name.localeCompare(b.name));
  const clientFilter = state.ui.reportClientFilter || 'all';
  const billableFilter = state.ui.reportBillableFilter || 'all';
  const preset = state.ui.reportPreset || 'this-week';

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

  const presets = [
    ['today', 'Today'],
    ['yesterday', 'Yesterday'],
    ['this-week', 'This Week'],
    ['last-week', 'Last Week'],
    ['this-month', 'This Month'],
    ['last-month', 'Last Month'],
    ['all', 'All Time'],
    ['custom', 'Custom'],
  ];

  const presetPills = presets
    .map(
      ([key, label]) =>
        `<button type="button" class="pill ${preset === key ? 'active' : ''}" data-action="set-report-preset" data-id="${key}">${label}</button>`
    )
    .join('');

  const clientOptions = [
    `<option value="all" ${clientFilter === 'all' ? 'selected' : ''}>All Clients</option>`,
    ...clients.map(
      (c) => `<option value="${escapeHtml(c.id)}" ${clientFilter === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
    ),
    `<option value="unassigned" ${clientFilter === 'unassigned' ? 'selected' : ''}>Unassigned / Internal</option>`,
  ].join('');

  const breakdownHtml = report.byClient.length
    ? report.byClient
        .map((c) => {
          const pct = report.totalRoundedMs > 0 ? Math.round((c.roundedMs / report.totalRoundedMs) * 100) : 0;
          return `
            <div>
              <div class="breakdown-item-head">
                <span><span class="color-dot" style="background:${escapeHtml(c.color)};margin-right:6px;"></span><strong>${escapeHtml(c.name)}</strong></span>
                <span class="tabular">${formatDuration(c.roundedMs, { includeSeconds: false })} · <strong>${formatCurrency(c.amount, state.settings.currency)}</strong></span>
              </div>
              <div class="breakdown-track">
                <div class="breakdown-fill" style="width:${pct}%;background:${escapeHtml(c.color)}"></div>
              </div>
            </div>
          `;
        })
        .join('')
    : '<div class="field-hint">No client activity recorded for these filters.</div>';

  const itemRowsHtml = report.byItem.length
    ? report.byItem
        .map(
          (i) => `
          <tr>
            <td><span class="color-dot" style="background:${escapeHtml(i.clientColor)};margin-right:6px;"></span>${escapeHtml(i.clientName)}</td>
            <td>
              <strong>${escapeHtml(i.name)}</strong>
              ${i.project ? `<div class="field-hint">${escapeHtml(i.project)}</div>` : ''}
            </td>
            <td class="num">${i.sliceCount}</td>
            <td class="num mono">${formatDuration(i.roundedMs, { includeSeconds: false })} <span class="field-hint">(${formatDecimalHours(i.roundedMs)})</span></td>
            <td class="num">${i.billable ? formatCurrency(i.rate, state.settings.currency) : '<span class="badge">Non-billable</span>'}</td>
            <td class="num"><strong>${formatCurrency(i.amount, state.settings.currency)}</strong></td>
          </tr>
        `
        )
        .join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:24px;">No tracked hours match the current filters.</td></tr>';

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Timesheet Reports</h1>
        <p class="page-sub">
          Filter by client or period, review billable totals, and export Excel-ready CSV or printable PDF timesheets.
        </p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn" data-action="export-summary-csv">${icon('download', 15)} Summary CSV</button>
        <button type="button" class="btn" data-action="export-detailed-csv">${icon('download', 15)} Detailed CSV</button>
        <button type="button" class="btn btn-primary" data-action="print-timesheet">${icon('print', 15)} Print / PDF</button>
      </div>
    </div>

    <div class="pill-bar">${presetPills}</div>

    <div class="report-filters">
      ${
        preset === 'custom'
          ? `
        <div class="filter-field">
          <label for="rep-start">From</label>
          <input id="rep-start" type="date" class="input" value="${escapeHtml(state.ui.reportCustomStart || '')}" data-change="report-custom-start" />
        </div>
        <div class="filter-field">
          <label for="rep-end">To</label>
          <input id="rep-end" type="date" class="input" value="${escapeHtml(state.ui.reportCustomEnd || '')}" data-change="report-custom-end" />
        </div>`
          : ''
      }
      <div class="filter-field">
        <label for="rep-client">Client</label>
        <select id="rep-client" class="select" data-change="report-client-filter">${clientOptions}</select>
      </div>
      <div class="filter-field">
        <label for="rep-bill">Billable Status</label>
        <select id="rep-bill" class="select" data-change="report-billable-filter">
          <option value="all" ${billableFilter === 'all' ? 'selected' : ''}>All Time</option>
          <option value="billable" ${billableFilter === 'billable' ? 'selected' : ''}>Billable Only</option>
          <option value="non-billable" ${billableFilter === 'non-billable' ? 'selected' : ''}>Non-billable Only</option>
        </select>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Total Hours${state.settings.roundingMinutes ? ` (${state.settings.roundingMinutes}m round)` : ''}</div>
        <div class="kpi-value mono">${formatDuration(report.totalRoundedMs, { includeSeconds: false })}</div>
        <div class="kpi-sub">${formatDecimalHours(report.totalRoundedMs)} decimal</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Billable Hours</div>
        <div class="kpi-value mono">${formatDuration(report.billableMs, { includeSeconds: false })}</div>
        <div class="kpi-sub">${report.totalRoundedMs > 0 ? Math.round((report.billableMs / report.totalRoundedMs) * 100) : 0}% of total</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Billable Amount</div>
        <div class="kpi-value">${formatCurrency(report.totalAmount, state.settings.currency)}</div>
        <div class="kpi-sub">${state.settings.currency}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Time Slices</div>
        <div class="kpi-value">${report.sliceCount}</div>
        <div class="kpi-sub">${report.byClient.length} client${report.byClient.length === 1 ? '' : 's'}</div>
      </div>
    </div>

    <div class="report-grid">
      <div class="card">
        <h2 class="card-title">Daily Hours (Blue = Billable)</h2>
        ${renderDailyChartSvg(report.byDay)}
      </div>
      <div class="card">
        <h2 class="card-title">By Client</h2>
        <div class="breakdown-list">${breakdownHtml}</div>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">Work Item Breakdown</h2>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Client</th>
              <th>Work Item</th>
              <th class="num">Slices</th>
              <th class="num">Hours</th>
              <th class="num">Rate</th>
              <th class="num">Amount</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}
