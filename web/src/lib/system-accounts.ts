import type { Account } from '@/lib/api/queries'
import { formatMoney, localeForRegion, normalizeSpaces } from '@/lib/format'

/**
 * Savings and Investments: the two accounts every household gets (`systemKey`). They
 * move only through transfers, sit outside the ≈ Total by default, and are listed under
 * it, Savings first. Investments keeps money in and money out apart and has its own page.
 */
export function isSystemAccount(a: { systemKey?: string | null }): boolean {
  return a.systemKey != null
}

/** Active accounts split for lists: the everyday ones (above Total), then Savings and Investments. */
export function splitAccounts<T extends { systemKey?: string | null; archived: boolean }>(
  items: readonly T[],
): { everyday: T[]; stash: T[] } {
  const active = items.filter((a) => !a.archived)
  return {
    everyday: active.filter((a) => !isSystemAccount(a)),
    stash: [...active.filter((a) => a.systemKey === 'savings'), ...active.filter((a) => a.systemKey === 'investments')],
  }
}

/** Where an account's row leads: Investments has its own page, the rest open Activity filtered to them. */
export function accountHref(a: Pick<Account, 'id' | 'type'>): string {
  return a.type === 'investment' ? '/investments' : `/activity?account=${a.id}`
}

/**
 * The amount a list shows for an account: its balance, or for Investments its value once
 * one is recorded (≈ when transfers since have been added to it).
 */
export function shownAmount(a: Pick<Account, 'balanceMinor' | 'investment'>): { minor: number; approx: boolean } {
  const value = a.investment?.valueMinor
  if (value != null) return { minor: value, approx: value !== a.investment?.valuedMinor }
  return { minor: a.balanceMinor, approx: false }
}

export type GainTone = 'up' | 'down' | 'flat'

/**
 * A gain or loss: "+1.600,00 lei" and "+16,7 %" (a loss: "−300,00 lei", "−3,2 %").
 * The sign and an icon carry the meaning, never color alone (design § 9).
 */
export function formatGain(
  gainMinor: number,
  basisPoints: number | null | undefined,
  currency: string,
  opts: { region?: string | null } = {},
): { amount: string; percent: string | null; tone: GainTone } {
  const tone: GainTone = gainMinor > 0 ? 'up' : gainMinor < 0 ? 'down' : 'flat'
  const amount = formatMoney(gainMinor, currency, { region: opts.region, kind: gainMinor > 0 ? 'income' : undefined })
  if (basisPoints == null) return { amount, percent: null, tone }
  const percent = new Intl.NumberFormat(localeForRegion(opts.region), {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  }).format(basisPoints / 10000)
  return { amount, percent: normalizeSpaces(percent).replace('-', '−'), tone }
}
