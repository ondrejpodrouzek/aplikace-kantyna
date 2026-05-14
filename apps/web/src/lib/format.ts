export function formatCzk(cents: number): string {
  const value = (cents / 100).toLocaleString('cs-CZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${value} Kč`;
}

export function formatCzechDate(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('cs-CZ', {
    timeZone: 'Europe/Prague',
    dateStyle: 'long',
  }).format(d);
}

export function formatCzechDateTime(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('cs-CZ', {
    timeZone: 'Europe/Prague',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);
}

export function weekdayLabel(dateStr: string): string {
  // dateStr is YYYY-MM-DD; treat it as local date.
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y!, m! - 1, d!);
  return new Intl.DateTimeFormat('cs-CZ', { weekday: 'long' }).format(date);
}

export function isCutoffPassed(cutoffIso: string, now = new Date()): boolean {
  return new Date(cutoffIso).getTime() <= now.getTime();
}
