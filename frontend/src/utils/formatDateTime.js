const istDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const reportShortDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

export function formatDateTime(value) {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return istDateTimeFormatter.format(date);
}

export function formatReportShortDate(value) {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return reportShortDateFormatter
    .format(date)
    .replace(',', '')
    .replace(/\bam\b|\bpm\b/i, (m) => m.toUpperCase());
}

export function formatDuration(reqTime, resTime) {
  if (!reqTime || !resTime) return '-';
  const start = new Date(reqTime).getTime();
  const end = new Date(resTime).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return '-';
  const diffMs = Math.max(0, end - start);
  if (diffMs < 1000) return `${diffMs} ms`;
  const totalSec = Math.floor(diffMs / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

export default formatDateTime;
