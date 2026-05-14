import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { LedgerEntryView } from '../lib/types';

export function useBalance() {
  return useQuery({
    queryKey: ['credits', 'balance'],
    queryFn: () => api<{ balanceCents: number }>('/credits/balance'),
    staleTime: 30_000,
  });
}

export function useLedger() {
  return useQuery({
    queryKey: ['credits', 'ledger'],
    queryFn: () => api<{ items: LedgerEntryView[] }>('/credits/ledger?limit=50'),
    staleTime: 30_000,
  });
}
