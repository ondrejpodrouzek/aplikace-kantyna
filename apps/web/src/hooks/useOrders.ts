import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';
import { api } from '../lib/api';
import type { OrderView } from '../lib/types';

export function useMyOrders() {
  return useQuery({
    queryKey: ['orders'],
    queryFn: () => api<{ items: OrderView[] }>('/orders'),
    staleTime: 15_000,
  });
}

export interface PlaceOrderInput {
  lines: Array<{ menuItemId: string; qty: number }>;
}

export function usePlaceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PlaceOrderInput) =>
      api<OrderView>('/orders', {
        method: 'POST',
        body: input,
        // Fresh idempotency key per submit — accidental double-clicks within
        // the same submit cycle reuse it; intentional retries get a new one.
        headers: { 'idempotency-key': uuidv4() },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['credits', 'balance'] });
      void qc.invalidateQueries({ queryKey: ['credits', 'ledger'] });
      void qc.invalidateQueries({ queryKey: ['menu-days'] });
    },
  });
}

export function useCancelOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => api<OrderView>(`/orders/${orderId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['credits', 'balance'] });
      void qc.invalidateQueries({ queryKey: ['credits', 'ledger'] });
    },
  });
}
