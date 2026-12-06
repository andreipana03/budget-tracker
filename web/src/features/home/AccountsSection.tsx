import { useTransferSheet } from '@/app/transfer-sheet'
import { ButtonLink } from '@/components/ui/Button'
import { Card, List, Row } from '@/components/ui/List'
import { Money } from '@/components/ui/Money'
import { Section } from '@/components/ui/Section'
import { InlineError, SkeletonRows } from '@/components/ui/States'
import { AccountTile } from '@/features/settings/parts'
import { accountIcon } from '@/lib/account-icon'
import { useAccounts, type Account } from '@/lib/api/queries'
import { accountHref, shownAmount, splitAccounts } from '@/lib/system-accounts'

import { accountsFooter } from './home-text'

/**
 * Home › Accounts (compact and medium only; at ≥1024 the sidebar shows the same
 * group). One single-line row per active everyday account (tile · name · balance in
 * its own currency) and a Total row with the ≈ total in the home currency, as in the
 * sidebar; then Savings and Investments in their own group (outside the Total).
 * A row opens Activity filtered to that account (Investments opens its page);
 * "Transfer" in the header opens the Transfer sheet (the sidebar has the same button
 * at ≥1024).
 */
export function AccountsSection() {
  const accounts = useAccounts()
  const transferSheet = useTransferSheet()
  const data = accounts.data
  const active = data?.items.filter((a) => !a.archived) ?? []
  const { everyday, stash } = splitAccounts(data?.items ?? [])
  const row = (a: Account) => {
    const shown = shownAmount(a)
    return (
      <Row
        key={a.id}
        leading={<AccountTile icon={accountIcon(a, data?.homeCurrency ?? a.currency)} />}
        title={a.name}
        trailing={<Money minor={shown.minor} currency={a.currency} approx={shown.approx} />}
        to={accountHref(a)}
      />
    )
  }

  return (
    <Section
      title="Accounts"
      action={active.length > 0 ? { label: 'Transfer', onClick: () => transferSheet.open() } : undefined}
      footer={data && active.length > 0 ? accountsFooter(data) : undefined}
    >
      {accounts.isError ? (
        <InlineError what="your accounts" onRetry={() => void accounts.refetch()} />
      ) : !data ? (
        <SkeletonRows count={3} />
      ) : active.length === 0 ? (
        <Card className="px-4 py-3.5 text-subhead text-label-2">
          No accounts yet.{' '}
          <ButtonLink to="/settings/accounts" variant="plain" size="small" className="-my-2 h-auto px-0">
            Add Account
          </ButtonLink>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {everyday.length > 0 && (
            <List>
              {everyday.map(row)}
              <Row
                title="Total"
                trailing={
                  <Money
                    minor={data.totalHomeMinor}
                    currency={data.homeCurrency}
                    approx={data.totalIsApproximate}
                    className="font-semibold text-label"
                  />
                }
              />
            </List>
          )}
          {stash.length > 0 && <List>{stash.map(row)}</List>}
        </div>
      )}
    </Section>
  )
}
