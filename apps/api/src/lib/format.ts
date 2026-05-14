/**
 * Locale-agnostic YYYY-MM-DD for the current instant in the given IANA tz.
 * Uses en-CA which is the only widely supported locale that outputs ISO date.
 */
export function todayInTz(tz: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function formatCzk(cents: number): string {
  const kc = (cents / 100).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${kc} Kč`;
}

export function formatCzechDateTime(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('cs-CZ', {
    timeZone: tz,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);
}
