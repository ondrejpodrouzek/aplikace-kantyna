import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { MenuDayView } from '../lib/types';

function weekRange(now = new Date()): { from: string; to: string } {
  // Monday of this week through Sunday of next week (covers ~10 working days).
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=Sun, 1=Mon
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const from = new Date(d);
  from.setDate(d.getDate() + mondayOffset);
  const to = new Date(from);
  to.setDate(from.getDate() + 13);
  return { from: ymd(from), to: ymd(to) };
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function useMenuWeek() {
  const { from, to } = weekRange();
  return useQuery({
    queryKey: ['menu-days', from, to],
    queryFn: () => api<{ items: MenuDayView[] }>(`/menu-days?from=${from}&to=${to}`),
    staleTime: 30_000,
  });
}
