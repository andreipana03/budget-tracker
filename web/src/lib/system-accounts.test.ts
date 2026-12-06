import { describe, expect, it } from 'vitest'

import { accountHref, formatGain, shownAmount, splitAccounts } from './system-accounts'

const acct = (name: string, systemKey: string | null = null, archived = false) => ({ name, systemKey, archived })

describe('splitAccounts', () => {
  it('puts everyday accounts first and Savings before Investments, leaving archived ones out', () => {
    const { everyday, stash } = splitAccounts([
      acct('Investments', 'investments'),
      acct('ING'),
      acct('Savings', 'savings'),
      acct('Old', null, true),
      acct('Cash'),
    ])
    expect(everyday.map((a) => a.name)).toEqual(['ING', 'Cash'])
    expect(stash.map((a) => a.name)).toEqual(['Savings', 'Investments'])
  })

  it('drops an archived Savings', () => {
    expect(splitAccounts([acct('Savings', 'savings', true), acct('Investments', 'investments')]).stash.map((a) => a.name)).toEqual([
      'Investments',
    ])
  })
})

describe('accountHref', () => {
  it('opens the Investments page for Investments and Activity for the rest', () => {
    expect(accountHref({ id: 'a', type: 'investment' })).toBe('/investments')
    expect(accountHref({ id: 'b', type: 'savings' })).toBe('/activity?account=b')
  })
})

describe('shownAmount', () => {
  const summary = { investedMinor: 0, withdrawnMinor: 0, gainMinor: null, gainBasisPoints: null, valuedOn: null }
  it('shows the balance until a value is recorded', () => {
    expect(shownAmount({ balanceMinor: 45000, investment: { ...summary, valueMinor: null, valuedMinor: null } })).toEqual({
      minor: 45000,
      approx: false,
    })
    expect(shownAmount({ balanceMinor: 100000 })).toEqual({ minor: 100000, approx: false })
  })
  it('shows the value, ≈ when transfers since were added to it', () => {
    expect(shownAmount({ balanceMinor: 1, investment: { ...summary, valueMinor: 48600, valuedMinor: 48600 } })).toEqual({
      minor: 48600,
      approx: false,
    })
    expect(shownAmount({ balanceMinor: 1, investment: { ...summary, valueMinor: 58600, valuedMinor: 48600 } })).toEqual({
      minor: 58600,
      approx: true,
    })
  })
})

describe('formatGain', () => {
  it('signs gains and losses in money and percent', () => {
    expect(formatGain(160000, 1600, 'RON', { region: 'RO' })).toEqual({ amount: '+1.600,00 lei', percent: '+16,0 %', tone: 'up' })
    expect(formatGain(-30000, -333, 'RON', { region: 'RO' })).toEqual({ amount: '−300,00 lei', percent: '−3,3 %', tone: 'down' })
    expect(formatGain(0, 0, 'RON', { region: 'RO' })).toEqual({ amount: '0,00 lei', percent: '0,0 %', tone: 'flat' })
  })
  it('leaves the percent out when nothing was invested', () => {
    expect(formatGain(5000, null, 'EUR', { region: 'RO' }).percent).toBeNull()
  })
})
