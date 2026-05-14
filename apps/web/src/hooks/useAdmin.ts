import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';
import { api } from '../lib/api';
import type {
  AdminUserView,
  CookingListReportView,
  DishView,
  InvoicingReportView,
  LedgerEntryView,
  MenuDayView,
  TenantView,
} from '../lib/types';

// --- Tenants & users ---------------------------------------------------------

export function useTenants() {
  return useQuery({
    queryKey: ['admin', 'tenants'],
    queryFn: () => api<{ items: TenantView[] }>('/admin/tenants'),
    staleTime: 60_000,
  });
}

export function useTenantUsers(tenantSlug: string | null, q: string) {
  return useQuery({
    enabled: tenantSlug !== null,
    queryKey: ['admin', 'users', tenantSlug, q],
    queryFn: () =>
      api<{ items: AdminUserView[] }>(
        `/admin/users?tenant=${encodeURIComponent(tenantSlug!)}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
      ),
    staleTime: 15_000,
  });
}

// --- Dishes ------------------------------------------------------------------

export function useDishes() {
  return useQuery({
    queryKey: ['admin', 'dishes'],
    queryFn: () => api<{ items: DishView[] }>('/admin/dishes'),
    staleTime: 30_000,
  });
}

export interface CreateDishInput {
  name: string;
  description?: string | null;
  allergens: string[];
  defaultPriceCents: number;
  active?: boolean;
}

export function useCreateDish() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateDishInput) =>
      api<DishView>('/admin/dishes', { method: 'POST', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'dishes'] });
    },
  });
}

// --- Menu days ---------------------------------------------------------------

export function useAdminMenuDays(tenantSlug: string | null, from: string, to: string) {
  return useQuery({
    enabled: tenantSlug !== null,
    queryKey: ['admin', 'menu-days', tenantSlug, from, to],
    queryFn: () =>
      api<{ items: MenuDayView[] }>(
        `/admin/menu-days?tenant=${encodeURIComponent(tenantSlug!)}&from=${from}&to=${to}`,
      ),
    staleTime: 15_000,
  });
}

export function usePublishMenuDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<MenuDayView>(`/admin/menu-days/${id}/publish`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'menu-days'] });
    },
  });
}

export interface CreateMenuDayInput {
  tenant: string;
  date: string;
  cutoffAt: string;
  holidayReason?: string | null;
  items: Array<{
    dishId: string;
    priceCents: number;
    capacity?: number | null;
    position?: number;
  }>;
}

export function useCreateMenuDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMenuDayInput) =>
      api<MenuDayView>('/admin/menu-days', { method: 'POST', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'menu-days'] });
    },
  });
}

// --- Reports -----------------------------------------------------------------

export function useCookingList(date: string) {
  return useQuery({
    queryKey: ['admin', 'cooking-list', date],
    queryFn: () => api<CookingListReportView>(`/admin/reports/cooking-list?date=${date}`),
    staleTime: 30_000,
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
}

export function useInvoicing(tenantSlug: string | null, month: string) {
  return useQuery({
    enabled: tenantSlug !== null && /^\d{4}-\d{2}$/.test(month),
    queryKey: ['admin', 'invoicing', tenantSlug, month],
    queryFn: () =>
      api<InvoicingReportView>(
        `/admin/reports/invoicing?tenant=${encodeURIComponent(tenantSlug!)}&month=${month}`,
      ),
    staleTime: 60_000,
  });
}

// --- Topup -------------------------------------------------------------------

export interface CreateTopupInput {
  userId: string;
  amountCents: number;
  note?: string;
}

export function useCreateTopup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTopupInput) =>
      api<LedgerEntryView>('/admin/topups', {
        method: 'POST',
        body: input,
        headers: { 'idempotency-key': uuidv4() },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'recent-topups'] });
    },
  });
}
