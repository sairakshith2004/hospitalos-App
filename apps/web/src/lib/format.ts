/**
 * Presentation rules shared by every page: hospital-local time is Asia/Kolkata (timestamps are
 * stored in UTC), and money is integer paise shown as rupees. No floating-point arithmetic on
 * amounts: paise are split with integer division and remainder.
 */
export const HOSPITAL_TZ = 'Asia/Kolkata';

const dateFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: HOSPITAL_TZ,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const timeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: HOSPITAL_TZ,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: HOSPITAL_TZ,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** "20 Nov 2026" for a UTC timestamp or a plain YYYY-MM-DD hospital date. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  // A bare date is already a hospital calendar date: show it without shifting time zones.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return dateFmt.format(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 6, 30)));
  }
  return dateFmt.format(new Date(value));
}

export function formatTime(value: string | null | undefined): string {
  return value ? timeFmt.format(new Date(value)) : '—';
}

export function formatDateTime(value: string | null | undefined): string {
  return value ? dateTimeFmt.format(new Date(value)) : '—';
}

/** Today's hospital date (YYYY-MM-DD) from a clock; the server's /hospital `today` wins when known. */
export function hospitalToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: HOSPITAL_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts;
}

/** Adds whole days to a YYYY-MM-DD date (calendar arithmetic in UTC, no time-zone drift). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return t.toISOString().slice(0, 10);
}

/** ₹1,23,456.78 from integer paise (Indian digit grouping). */
export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) return '—';
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = abs % 100;
  const grouped = new Intl.NumberFormat('en-IN').format(rupees);
  return `${negative ? '−' : ''}₹${grouped}.${String(rest).padStart(2, '0')}`;
}

/**
 * Parses a rupee amount typed by a person ("1,250.5" → 125050 paise) without floating point.
 * Returns null when the text is not a valid non-negative amount with at most two decimals.
 */
export function parseRupeesToPaise(text: string): number | null {
  const clean = text.replace(/[₹,\s]/g, '');
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const rupees = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  return rupees * 100 + fraction;
}

export function formatCount(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n);
}

/** "in_consultation" → "In consultation". */
export function humanize(code: string): string {
  const text = code.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
