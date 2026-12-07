/**
 * Investments page data: the account (from the shared accounts list), the values people
 * recorded, its latest transfers, and the value writes. Every write calls invalidateMoney
 * so Home, the sidebar and this page agree.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiClient } from '@/lib/api/client'
import { unwrap } from '@/lib/api/errors'
import { invalidateMoney, queryKeys, useAccounts } from '@/lib/api/queries'
import type { components } from '@/lib/api/schema.gen'

export type Valuation = components['schemas']['Valuation']

/** The household's Investments account (archived too: its page still opens), or undefined. */
export function useInvestmentsAccount() {
  const accounts = useAccounts({ includeArchived: true })
  const account = accounts.data?.items.find((a) => a.type === 'investment')
  return { ...accounts, account, homeCurrency: accounts.data?.homeCurrency }
}

/** Recorded values, newest day first. */
export function useValuations(accountId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.valuations(accountId ?? ''),
    queryFn: () => unwrap(apiClient.GET('/accounts/{id}/valuations', { params: { path: { id: accountId! } } })),
    enabled: Boolean(accountId),
  })
}

/** The latest transfers in and out of the account (Activity has the full list). */
export function useRecentTransfers(accountId: string | undefined) {
  // `view` keeps this plain query's cache entry apart from Activity's infinite queries.
  const filters = { view: 'investments', accountId }
  return useQuery({
    queryKey: queryKeys.transactions(filters),
    queryFn: () =>
      unwrap(
        apiClient.GET('/transactions', {
          params: { query: { accountId: accountId!, includeTransfers: true, limit: 5 } },
        }),
      ),
    enabled: Boolean(accountId),
    select: (page) => page.transfers ?? [],
  })
}

export function useValuationMutations(accountId: string | undefined) {
  const queryClient = useQueryClient()
  const path = (valuationId: string) => ({ params: { path: { id: accountId!, valuationId } } })
  const settle = () => invalidateMoney(queryClient)
  return {
    record: useMutation({
      mutationFn: (body: { valueMinor: number; valuedOn: string }) =>
        unwrap(apiClient.POST('/accounts/{id}/valuations', { params: { path: { id: accountId! } }, body })),
      onSettled: settle,
    }),
    remove: useMutation({
      mutationFn: (valuationId: string) => unwrap(apiClient.DELETE('/accounts/{id}/valuations/{valuationId}', path(valuationId))),
      onSettled: settle,
    }),
    restore: useMutation({
      mutationFn: (valuationId: string) =>
        unwrap(apiClient.POST('/accounts/{id}/valuations/{valuationId}/restore', path(valuationId))),
      onSettled: settle,
    }),
  }
}
