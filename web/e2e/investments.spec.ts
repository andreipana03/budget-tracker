import { expect, test, type Page } from '@playwright/test'

import { WEB_URL } from './env.ts'
import { api, deleteUser, isCompact, registerViaApi, uniqueUser, type TestUser } from './helpers.ts'

let user: TestUser | undefined

test.afterEach(async () => {
  if (user) await deleteUser(user)
  user = undefined
})

interface AccountList {
  items: { id: string; name: string; systemKey: string | null }[]
}

/** A stat card value ("Invested" → "600 lei"). */
const stat = (page: Page, label: string) => page.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd')

test('keeps money in and out of Investments apart and shows the gain from a recorded value', async ({ page }, testInfo) => {
  // Every new household gets Savings and Investments. Put 600 lei in, take 100 out.
  const registered = await registerViaApi(page, uniqueUser(testInfo, 'inv'))
  user = registered
  const token = registered.accessToken
  const household = await api<{ today: string }>(page, token, 'GET', '/household')
  const ing = await api<{ id: string }>(page, token, 'POST', '/accounts', {
    name: 'ING Card',
    type: 'bank',
    currency: 'RON',
    openingBalanceMinor: 100000,
    openingBalanceOn: household.today,
  })
  const accounts = await api<AccountList>(page, token, 'GET', '/accounts')
  const investments = accounts.items.find((a) => a.systemKey === 'investments')!
  expect(accounts.items.find((a) => a.systemKey === 'savings')?.name).toBe('Savings')
  const transfer = (from: string, to: string, amount: number) =>
    api(page, token, 'POST', '/transfers', { fromAccountId: from, toAccountId: to, fromAmountMinor: amount, occurredOn: household.today })
  await transfer(ing.id, investments.id, 60000)
  await transfer(investments.id, ing.id, 10000)

  // Home (compact) or the sidebar (desktop) lists Investments under the Total; it opens its page.
  await page.goto('/')
  const list = isCompact(page) ? page.getByRole('region', { name: 'Accounts' }) : page.getByRole('complementary', { name: 'Sidebar' })
  await expect(list.getByRole('link', { name: /^Savings/ })).toContainText(/0,00\slei/)
  await list.getByRole('link', { name: /^Investments/ }).click()
  await expect(page).toHaveURL(`${WEB_URL}/investments`)
  await expect(page.getByRole('heading', { level: 1, name: 'Investments' })).toBeVisible()

  // The withdrawal doesn't lower what was invested.
  await expect(stat(page, 'Invested')).toContainText(/600\slei/)
  await expect(stat(page, 'Withdrawn')).toContainText(/100\slei/)
  await expect(stat(page, 'Still In')).toContainText(/500\slei/)
  await expect(page.getByText('Add what your investments are worth to see your gain or loss.')).toBeVisible()

  // Record today's value: 550 + 100 withdrawn − 600 invested = +50 lei, +8,3 %.
  await page.getByRole('button', { name: 'Update Value' }).filter({ visible: true }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Update Value' })
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Worth').fill('550')
  await sheet.getByRole('button', { name: 'Save Value' }).click()
  await expect(page.getByText('Value saved')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(page.getByText(/\+50,00\slei/)).toBeVisible()
  await expect(page.getByText(/\+8,3\s%/)).toBeVisible()
})
