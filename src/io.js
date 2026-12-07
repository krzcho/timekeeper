/**
 * Import/Export module:
 * - Excel-ready CSV exports (UTF-8 BOM) for Detailed Time Slices & Client/Work Item Summaries
 * - Full JSON Backup & Restore
 * - Epiforge Grindstone CSV Importer (auto-maps Grindstone columns & skips duplicates)
 * - Printable / Save-as-PDF Client Timesheet HTML generator
 */
import {
  escapeHtml,
  formatCurrency,
  formatDateShort,
  formatDecimalHours,
  formatDuration,
  generateId,
  parseDurationInput,
  toLocalDateKey,
  CLIENT_COLORS,
} from './utils.js';
import { activeRecords } from './domain.js';

export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * RFC 4180 compliant CSV parser (handles quoted commas, escaped quotes, and multiline fields).
 */
export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Builds Excel-ready Detailed Time Slices CSV string (prefixed with UTF-8 BOM).
 */
export function buildDetailedSlicesCsv(report, currency = 'USD') {
  const headers = [
    'Date',
    'Client',
    'Project',
    'Work Item',
    'Start',
    'End',
    'Duration (HH:MM:SS)',
    'Rounded Duration',
    'Decimal Hours',
    'Billable',
    `Hourly Rate (${currency})`,
    `Amount (${currency})`,
    'Notes',
  ];

  const lines = [headers.map(csvEscape).join(',')];
  for (const row of report.slices) {
    const startIso = new Date(row.slice.startTime).toISOString();
    const endIso = row.slice.endTime ? new Date(row.slice.endTime).toISOString() : 'Running';
    lines.push(
      [
        toLocalDateKey(row.slice.startTime),
        row.client ? row.client.name : 'Unassigned',
        row.item.project || '',
        row.item.name,
        startIso,
        endIso,
        formatDuration(row.rawMs),
        formatDuration(row.roundedMs),
        (row.roundedMs / 3_600_000).toFixed(2),
        row.item.billable ? 'Yes' : 'No',
        row.rate.toFixed(2),
        row.amount.toFixed(2),
        row.slice.notes || '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Builds Client & Work Item Summary CSV string (ideal for client invoicing).
 */
export function buildSummaryCsv(report, currency = 'USD') {
  const headers = [
    'Client',
    'Project',
    'Work Item',
    'Time Slices',
    'Duration (HH:MM:SS)',
    'Decimal Hours',
    'Billable',
    `Hourly Rate (${currency})`,
    `Amount (${currency})`,
  ];

  const lines = [headers.map(csvEscape).join(',')];
  for (const item of report.byItem) {
    lines.push(
      [
        item.clientName,
        item.project,
        item.name,
        item.sliceCount,
        formatDuration(item.roundedMs),
        (item.roundedMs / 3_600_000).toFixed(2),
        item.billable ? 'Yes' : 'No',
        item.rate.toFixed(2),
        item.amount.toFixed(2),
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Imports Epiforge Grindstone CSV exports (or generic time-tracking CSVs) into TimeKeeper entities.
 * Automatically creates missing Clients & Work Items and deduplicates existing Time Slices.
 */
export function importGrindstoneCsv(csvText, existingData, now = Date.now()) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    throw new Error('CSV file must include a header row and at least one time entry row.');
  }

  const rawHeaders = rows[0].map((h) => h.trim().toLowerCase());
  const findCol = (aliases) => rawHeaders.findIndex((h) => aliases.includes(h));

  const colWorkItem = findCol(['work item', 'workitem', 'work_item', 'task', 'item', 'name', 'title']);
  const colClient = findCol(['client', 'customer', 'account', 'organization', 'company']);
  const colProject = findCol(['project', 'category', 'group']);
  const colStart = findCol(['start', 'start time', 'starttime', 'start_time', 'started', 'begin', 'from']);
  const colEnd = findCol(['end', 'end time', 'endtime', 'end_time', 'ended', 'stop', 'finish', 'to']);
  const colDuration = findCol(['duration', 'time', 'elapsed', 'hours', 'length', 'duration (hh:mm:ss)']);
  const colNotes = findCol(['notes', 'note', 'description', 'comments', 'comment', 'memo']);
  const colRate = findCol(['rate', 'hourly rate', 'hourly_rate', 'billing rate']);
  const colBillable = findCol(['billable', 'is billable']);

  if (colWorkItem === -1) {
    throw new Error('Could not find a "Work Item" (or "Task"/"Name") column in the CSV header.');
  }
  if (colStart === -1) {
    throw new Error('Could not find a "Start" (or "Start Time") column in the CSV header.');
  }

  const clients = [...(existingData.clients || [])];
  const workItems = [...(existingData.workItems || [])];
  const timeSlices = [...(existingData.timeSlices || [])];

  const clientByName = new Map(
    activeRecords(clients).map((c) => [c.name.trim().toLowerCase(), c])
  );
  const itemByKey = new Map(
    activeRecords(workItems).map((w) => [`${w.clientId || ''}::${w.name.trim().toLowerCase()}`, w])
  );
  const existingSliceKeys = new Set(
    activeRecords(timeSlices).map((s) => `${s.workItemId}::${s.startTime}::${s.endTime ?? 'running'}`)
  );

  let addedClients = 0;
  let addedItems = 0;
  let addedSlices = 0;
  let skippedRows = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const workItemName = (r[colWorkItem] || '').trim();
    const startRaw = (r[colStart] || '').trim();
    if (!workItemName || !startRaw) {
      skippedRows++;
      continue;
    }

    const startMs = Date.parse(startRaw);
    if (Number.isNaN(startMs)) {
      skippedRows++;
      continue;
    }

    let endMs = null;
    if (colEnd !== -1 && (r[colEnd] || '').trim()) {
      const parsedEnd = Date.parse(r[colEnd].trim());
      if (!Number.isNaN(parsedEnd) && parsedEnd >= startMs) {
        endMs = parsedEnd;
      }
    }
    if (endMs === null && colDuration !== -1 && (r[colDuration] || '').trim()) {
      const durMs = parseDurationInput(r[colDuration].trim());
      if (durMs !== null) {
        endMs = startMs + durMs;
      }
    }
    if (endMs === null) {
      skippedRows++;
      continue;
    }

    // Resolve or create Client
    let clientId = null;
    const clientName = colClient !== -1 ? (r[colClient] || '').trim() : '';
    if (clientName && clientName.toLowerCase() !== 'unassigned') {
      const cKey = clientName.toLowerCase();
      let client = clientByName.get(cKey);
      if (!client) {
        client = {
          id: generateId(),
          name: clientName,
          color: CLIENT_COLORS[(clients.length) % CLIENT_COLORS.length],
          defaultRate: 0,
          notes: 'Imported from CSV',
          archived: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        clients.push(client);
        clientByName.set(cKey, client);
        addedClients++;
      }
      clientId = client.id;
    }

    // Resolve or create Work Item
    const project = colProject !== -1 ? (r[colProject] || '').trim() : '';
    const rawRate = colRate !== -1 ? parseFloat((r[colRate] || '').replace(/[^0-9.-]/g, '')) : NaN;
    const rawBillable = colBillable !== -1 ? (r[colBillable] || '').trim().toLowerCase() : '';
    const billable = rawBillable ? !['no', 'false', '0', 'non-billable'].includes(rawBillable) : true;

    const wKey = `${clientId || ''}::${workItemName.toLowerCase()}`;
    let item = itemByKey.get(wKey);
    if (!item) {
      item = {
        id: generateId(),
        clientId,
        name: workItemName,
        project,
        billable,
        hourlyRate: Number.isFinite(rawRate) ? rawRate : null,
        tags: [],
        notes: '',
        estimateMinutes: null,
        completed: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      workItems.push(item);
      itemByKey.set(wKey, item);
      addedItems++;
    }

    const sliceKey = `${item.id}::${startMs}::${endMs}`;
    if (existingSliceKeys.has(sliceKey)) {
      skippedRows++;
      continue;
    }

    const notes = colNotes !== -1 ? (r[colNotes] || '').trim() : '';
    timeSlices.push({
      id: generateId(),
      workItemId: item.id,
      startTime: startMs,
      endTime: endMs,
      notes,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    existingSliceKeys.add(sliceKey);
    addedSlices++;
  }

  return {
    data: {
      ...existingData,
      clients,
      workItems,
      timeSlices,
    },
    stats: { addedClients, addedItems, addedSlices, skippedRows },
  };
}

/**
 * Validates an imported JSON backup file.
 */
export function parseJsonBackup(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid JSON backup file.');
  }
  if (!Array.isArray(parsed.clients) || !Array.isArray(parsed.workItems) || !Array.isArray(parsed.timeSlices)) {
    throw new Error('JSON backup is missing required clients, workItems, or timeSlices arrays.');
  }
  return parsed;
}

/**
 * Triggers a browser file download (works on Desktop browsers & iOS Safari).
 */
export function downloadFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 200);
}

/**
 * Builds clean, invoice-grade printable HTML for Save-as-PDF / Print.
 */
export function buildPrintableTimesheetHtml({ report, rangeLabel, startMs, endMs, clientLabel, currency, roundingMinutes }) {
  const rangeText = startMs > 0 && endMs < Number.MAX_SAFE_INTEGER
    ? `${formatDateShort(startMs)} – ${formatDateShort(endMs)}`
    : rangeLabel;

  const summaryRows = report.byItem
    .map(
      (i) => `
      <tr>
        <td><strong>${escapeHtml(i.clientName)}</strong></td>
        <td>${escapeHtml(i.name)}${i.project ? ` <span class="p-muted">(${escapeHtml(i.project)})</span>` : ''}</td>
        <td class="p-num">${i.sliceCount}</td>
        <td class="p-num">${formatDuration(i.roundedMs, { includeSeconds: false })} (${formatDecimalHours(i.roundedMs)})</td>
        <td class="p-num">${i.billable ? formatCurrency(i.rate, currency) : 'Non-billable'}</td>
        <td class="p-num"><strong>${formatCurrency(i.amount, currency)}</strong></td>
      </tr>`
    )
    .join('');

  const sliceRows = report.slices
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(toLocalDateKey(s.slice.startTime))}</td>
        <td>${escapeHtml(s.client ? s.client.name : 'Unassigned')}</td>
        <td>${escapeHtml(s.item.name)}</td>
        <td>${escapeHtml(s.slice.notes || '—')}</td>
        <td class="p-num">${formatDuration(s.roundedMs, { includeSeconds: false })}</td>
        <td class="p-num">${formatCurrency(s.amount, currency)}</td>
      </tr>`
    )
    .join('');

  return `
    <div class="print-sheet">
      <div class="print-header">
        <div>
          <h1>Timesheet Report</h1>
          <div class="p-muted">${escapeHtml(clientLabel)} · ${escapeHtml(rangeText)}</div>
          ${roundingMinutes ? `<div class="p-muted">Billing rounding: ${roundingMinutes} min increments</div>` : ''}
        </div>
        <div class="print-totals">
          <div><span>Total Hours</span><strong>${formatDecimalHours(report.totalRoundedMs)}</strong></div>
          <div><span>Billable Amount</span><strong>${formatCurrency(report.totalAmount, currency)}</strong></div>
        </div>
      </div>

      <h2>Summary by Work Item</h2>
      <table class="print-table">
        <thead>
          <tr>
            <th>Client</th>
            <th>Work Item</th>
            <th class="p-num">Slices</th>
            <th class="p-num">Duration</th>
            <th class="p-num">Rate</th>
            <th class="p-num">Amount</th>
          </tr>
        </thead>
        <tbody>${summaryRows || '<tr><td colspan="6">No time recorded in this period.</td></tr>'}</tbody>
      </table>

      <h2>Detailed Time Slices</h2>
      <table class="print-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Client</th>
            <th>Work Item</th>
            <th>Notes</th>
            <th class="p-num">Duration</th>
            <th class="p-num">Amount</th>
          </tr>
        </thead>
        <tbody>${sliceRows || '<tr><td colspan="6">No time slices.</td></tr>'}</tbody>
      </table>

      <div class="print-footer">Generated by TimeKeeper on ${escapeHtml(new Date().toLocaleString())}</div>
    </div>
  `;
}
