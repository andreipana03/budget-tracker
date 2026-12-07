import { useState } from 'react'

import { Screen, ToolbarButton, ToolbarGroup } from '@/app/Screen'
import { useTransferSheet } from '@/app/transfer-sheet'
import { EmptyState, GlassButton, InlineError, List, Money, Row, Section, SkeletonRows } from '@/components/ui'
import { useAccounts, useHousehold, type Account } from '@/lib/api/queries'
import { shownAmount, splitAccounts } from '@/lib/system-accounts'

import { AccountSheet } from './AccountSheet'
import { AccountTile } from './parts'
import { accountType, SETTINGS_COLUMN } from './settings-logic'

/**
 * Accounts (/settings/accounts): everyday accounts with the ≈ total, then Savings and
 * Investments (predefined, transfers only), archived ones apart; add/edit in a sheet.
 * "Transfer" (⇄ in the compact top bar, a toolbar button on desktop) moves money
 * between them in the Transfer sheet.
 */
export function AccountsPage() {
  const accounts = useAccounts({ includeArchived: true })
  const household = useHousehold()
  const transferSheet = useTransferSheet()
  const [sheet, setSheet] = useState<{ open: boolean; account: Account | null }>({ open: false, account: null })

  const add = () => setSheet({ open: true, account: null })
  const transfer = () => transferSheet.open()
  const data = accounts.data
  const active = data?.items.filter((a) => !a.archived) ?? []
  const archived = data?.items.filter((a) => a.archived) ?? []
  const { everyday, stash } = splitAccounts(data?.items ?? [])

  const row = (a: Account) => {
    const type = accountType(a.type)
    const foreign = data && a.currency !== data.homeCurrency
    const shown = shownAmount(a)
    const notes = [type.label, a.currency, a.includeInTotal ? null : 'Not in total'].filter(Boolean).join(' · ')
    return (
      <Row
        key={a.id}
        leading={<AccountTile icon={type.icon} size={40} />}
        title={a.name}
        subtitle={notes}
        trailing={<Money minor={shown.minor} currency={a.currency} approx={shown.approx} />}
        trailingSub={
          foreign && a.balanceHomeMinor !== null && data ? (
            <Money minor={a.balanceHomeMinor} currency={data.homeCurrency} approx />
          ) : undefined
        }
        accessory="disclosure"
        onClick={() => setSheet({ open: true, account: a })}
        aria-label={`${a.name}, ${notes}. Edit Account`}
      />
    )
  }

  return (
    <Screen
      title="Accounts"
      back={{ to: '/settings', label: 'Back to Settings' }}
      hideToolbarActions
      topBarActions={
        <>
          {active.length > 0 && (
            <GlassButton icon="arrows-left-right" label="Transfer Between Accounts" title="Transfer Between Accounts" onClick={transfer} />
          )}
          <GlassButton text="Add Account" onClick={add} />
        </>
      }
      toolbarControls={
        <ToolbarGroup label="Accounts">
          {active.length > 0 && (
            <ToolbarButton icon="arrows-left-right" onClick={transfer}>
              Transfer
            </ToolbarButton>
          )}
          <ToolbarButton icon="plus" onClick={add}>
            Add Account
          </ToolbarButton>
        </ToolbarGroup>
      }
    >
      <div className={SETTINGS_COLUMN}>
        {accounts.isError ? (
          <InlineError what="your accounts" onRetry={() => void accounts.refetch()} />
        ) : accounts.isPending ? (
          <SkeletonRows count={3} variant="double" />
        ) : active.length === 0 && archived.length === 0 ? (
          <EmptyState
            icon="wallet"
            title="No Accounts Yet"
            message="Add where your money lives: cash, a bank card or savings."
            action={{ label: 'Add Account', onClick: add, icon: 'plus' }}
          />
        ) : (
          <>
            <Section
              footer={
                data && everyday.length > 0 ? (
                  <>
                    Total <Money minor={data.totalHomeMinor} currency={data.homeCurrency} approx={data.totalIsApproximate} />
                    {data.totalIsApproximate ? ', with other currencies converted at today’s BNR rate' : ''}. Accounts with
                    Include in Total off aren’t counted.
                  </>
                ) : undefined
              }
            >
              {everyday.length > 0 ? (
                <List>{everyday.map(row)}</List>
              ) : (
                <p className="m-0 px-4 text-subhead text-label-2">
                  {active.length > 0 ? 'Add the accounts you spend from: cash, a bank card.' : 'Every account is archived.'}
                </p>
              )}
            </Section>
            {stash.length > 0 && (
              <Section
                title="Savings & Investments"
                footer="Money moves in and out of these with Transfer. Investments keeps what you put in and what you take out apart."
              >
                <List>{stash.map(row)}</List>
              </Section>
            )}
            {archived.length > 0 && (
              <Section title="Archived" footer="Archived accounts keep their history but aren’t offered when you add a transaction.">
                <List>{archived.map(row)}</List>
              </Section>
            )}
          </>
        )}
      </div>

      {household.data && (
        <AccountSheet
          open={sheet.open}
          onOpenChange={(open) => setSheet((s) => ({ ...s, open }))}
          account={sheet.account}
          homeCurrency={household.data.homeCurrency}
          today={household.data.today}
        />
      )}
    </Screen>
  )
}
