/**
 * Shared formatting, parsing, escaping, and ID helpers (browser + Node compatible).
 */

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'tk-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function pad2(n) {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

/**
 * Formats milliseconds as HH:MM:SS (for live stopwatches) or H:MM (compact).
 */
export function formatDuration(ms, { includeSeconds = true } = {}) {
  const safe = Math.max(0, Math.floor(ms || 0));
  const totalSec = Math.floor(safe / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (includeSeconds) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${hours}h ${pad2(minutes)}m`;
}

export function formatDecimalHours(ms) {
  const hours = Math.max(0, (ms || 0) / 3_600_000);
  return `${hours.toFixed(2)}h`;
}

/**
 * Parses flexible duration input into milliseconds:
 * "1h 30m", "1.5h", "1:30", "1:30:15", "90m", "45" (minutes).
 */
export function parseDurationInput(input) {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim().toLowerCase();
  if (!raw) return null;

  // HH:MM or HH:MM:SS
  const colonMatch = raw.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    const s = colonMatch[3] ? Number(colonMatch[3]) : 0;
    if (m >= 60 || s >= 60) return null;
    return ((h * 3600) + (m * 60) + s) * 1000;
  }

  // Unit tokens like "1h 30m 10s", "1.5h", "45m"
  const tokenRegex = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/g;
  let totalMs = 0;
  let matchedAny = false;
  let match;
  while ((match = tokenRegex.exec(raw)) !== null) {
    matchedAny = true;
    const val = Number(match[1]);
    const unit = match[2][0];
    if (unit === 'h') totalMs += val * 3_600_000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 's') totalMs += val * 1000;
  }
  if (matchedAny) {
    return Math.round(totalMs);
  }

  // Plain number = minutes
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    return Math.round(Number(raw) * 60_000);
  }

  return null;
}

export function formatCurrency(amount, currency = 'USD') {
  const num = Number(amount || 0);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currency || '$'} ${num.toFixed(2)}`;
  }
}

export function toLocalDateKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function toLocalDateTimeInput(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fromLocalDateTimeInput(str) {
  if (!str) return null;
  const ts = new Date(str).getTime();
  return Number.isNaN(ts) ? null : ts;
}

export function formatTimeShort(ts) {
  if (!ts) return 'Running…';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateHeading(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const todayKey = toLocalDateKey(Date.now());
  const yestKey = toLocalDateKey(Date.now() - 86_400_000);
  const formatted = dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if (dateKey === todayKey) return `Today — ${formatted}`;
  if (dateKey === yestKey) return `Yesterday — ${formatted}`;
  return formatted;
}

export function formatDateShort(ts) {
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export function debounce(fn, wait = 250) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export const CLIENT_COLORS = [
  '#4f46e5', // Indigo
  '#0284c7', // Sky
  '#0d9488', // Teal
  '#16a34a', // Green
  '#ca8a04', // Amber
  '#ea580c', // Orange
  '#dc2626', // Red
  '#db2777', // Pink
  '#9333ea', // Purple
  '#475569', // Slate
];
