import { useState } from 'react'

import { Screen, ToolbarButton, ToolbarGroup } from '@/app/Screen'
import { useTransferSheet } from '@/app/transfer-sheet'
import {
  Button,
  Card,
  EmptyState,
  GlassButton,
  HeroAmount,
  Icon,
  InlineError,
  List,
  Money,
  Pill,
  Row,
  Section,
  SkeletonBlock,
  SkeletonRows,
  StatCards,
} from '@/components/ui'
import { TransferRow } from '@/features/transfers/TransferRow'
import { useOpenSession } from '@/features/budgets/use-open-session'
import { useHousehold, type Account } from '@/lib/api/queries'
import { formatShortDate, useRegion } from '@/lib/format'
import { formatGain } from '@/lib/system-accounts'
import { cn } from '@/lib/utils'

import { useInvestmentsAccount, useRecentTransfers, useValuations, type Valuation } from './useInvestments'
import { ValueSheet } from './ValueSheet'

/**
 * Investments (/investments, from its row on Home and in the sidebar). What it's worth
 * (the latest recorded value plus transfers since), the gain or loss, and money in and
 * out kept apart: Invested (opening + transfers in), Withdrawn (transfers out), Still In.
 * "Add Money" / "Withdraw" open the Transfer sheet preset to this account; "Update
 * Value" records today's value. Recorded values and the latest transfers are listed below.
 */
export function InvestmentsPage() {
  const { account, homeCurrency, isError, refetch } = useInvestmentsAccount()
  const household = useHousehold()
  const transferSheet = useTransferSheet()
  const [sheet, setSheet] = useState<{ open: boolean; valuation: Valuation | null }>({ open: false, valuation: null })
  const session = useOpenSession(sheet.open)
  const today = household.data?.today ?? ''
  const active = account && !account.archived

  const addMoney = () => account && transferSheet.open({ toAccountId: account.id })
  const withdraw = () => account && transferSheet.open({ fromAccountId: account.id })
  const updateValue = () => setSheet({ open: true, valuation: null })

  return (
    <Screen
      title={account?.name ?? 'Investments'}
      back={{ to: '/', label: 'Back to Home' }}
      topBarActions={active && <GlassButton text="Update Value" onClick={updateValue} />}
      toolbarControls={
        active && (
          <ToolbarGroup label="Investments">
            <ToolbarButton icon="plus" onClick={addMoney}>
              Add Money
            </ToolbarButton>
            <ToolbarButton icon="minus" onClick={withdraw}>
              Withdraw
            </ToolbarButton>
            <ToolbarButton icon="pencil-simple" onClick={updateValue}>
              Update Value
            </ToolbarButton>
          </ToolbarGroup>
        )
      }
    >
      <div className="flex flex-col gap-7 pb-6 lg:grid lg:grid-cols-12 lg:items-start lg:gap-5">
        {isError && !account ? (
          <InlineError what="your investments" onRetry={() => void refetch()} className="lg:col-span-12" />
        ) : homeCurrency === undefined ? (
          <Card padded className="lg:col-span-12" aria-hidden>
            <SkeletonBlock className="h-10 w-48" />
            <SkeletonBlock className="mt-5 h-6 w-full" />
          </Card>
        ) : !account ? (
          <Card className="lg:col-span-12">
            <EmptyState icon="chart-line-up" title="No Investments Account" message="It may have been removed." />
          </Card>
        ) : (
          <>
            <ValueCard
              account={account}
              today={today}
              onUpdate={updateValue}
              onAdd={addMoney}
              onWithdraw={withdraw}
              className="lg:col-span-12"
            />
            <Values account={account} today={today} onOpen={(v) => setSheet({ open: true, valuation: v })} />
            <Transfers account={account} />
          </>
        )}
      </div>
      {account && today && (
        <ValueSheet
          key={session}
          open={sheet.open}
          onOpenChange={(open) => setSheet((s) => ({ ...s, open }))}
          accountId={account.id}
          currency={account.currency}
          today={today}
          valuation={sheet.valuation}
        />
      )}
    </Screen>
  )
}

function ValueCard({
  account,
  today,
  onUpdate,
  onAdd,
  onWithdraw,
  className,
}: {
  account: Account
  today: string
  onUpdate: () => void
  onAdd: () => void
  onWithdraw: () => void
  className?: string
}) {
  const region = useRegion()
  const inv = account.investment
  const cur = account.currency
  const value = inv?.valueMinor ?? null
  const estimated = value !== null && value !== inv?.valuedMinor
  const gain = inv?.gainMinor != null ? formatGain(inv.gainMinor, inv.gainBasisPoints, cur, { region }) : null

  return (
    <Card padded className={className}>
      <p className="m-0 flex items-center gap-2 text-footnote font-semibold text-label-2">
        {value !== null ? 'Worth Now' : 'Still In'}
        {account.archived && <Pill>Archived</Pill>}
      </p>
      <HeroAmount minor={value ?? account.balanceMinor} currency={cur} size="large-title" approx={estimated} className="mt-0.5" />

      {gain && (
        <p
          className={cn(
            'm-0 mt-1 flex items-center gap-1 text-subhead font-semibold tabular-nums',
            gain.tone === 'up' ? 'text-positive' : 'text-label',
          )}
        >
          <Icon name={gain.tone === 'down' ? 'trend-down' : 'trend-up'} className="text-[15px]" />
          {gain.amount}
          {gain.percent && <span>· {gain.percent}</span>}
          <span className="font-normal text-label-2">{gain.tone === 'down' ? 'loss' : 'gain'}</span>
        </p>
      )}
      <p className="m-0 mt-1 text-footnote text-label-2">
        {inv?.valuedOn
          ? `Value from ${formatShortDate(inv.valuedOn, today)}${estimated ? ', plus the transfers since' : ''}.`
          : 'Add what your investments are worth to see your gain or loss.'}
      </p>

      <StatCards
        className="mt-5"
        items={[
          { label: 'Invested', minor: inv?.investedMinor ?? account.balanceMinor, currency: cur },
          { label: 'Withdrawn', minor: inv?.withdrawnMinor ?? 0, currency: cur },
          { label: 'Still In', minor: account.balanceMinor, currency: cur },
        ]}
      />

      {!account.archived && (
        <div className="mt-5 flex flex-wrap gap-2 lg:hidden">
          <Button variant="secondary" size="small" onClick={onAdd}>
            Add Money
          </Button>
          <Button variant="secondary" size="small" onClick={onWithdraw}>
            Withdraw
          </Button>
          {value === null && (
            <Button variant="prominent" size="small" onClick={onUpdate}>
              Update Value
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}

function Values({ account, today, onOpen }: { account: Account; today: string; onOpen: (v: Valuation) => void }) {
  const values = useValuations(account.id)
  return (
    <Section
      title="Values"
      className="lg:col-span-5"
      footer="Withdrawals don’t lower Invested: what you put in and what you take out are counted apart."
    >
      {values.isError ? (
        <InlineError what="the values" onRetry={() => void values.refetch()} />
      ) : !values.data ? (
        <SkeletonRows count={2} />
      ) : values.data.items.length === 0 ? (
        <Card padded className="text-subhead text-label-2">
          No values yet. Use Update Value when you check your broker.
        </Card>
      ) : (
        <List>
          {values.data.items.map((v) => (
            <Row
              key={v.id}
              title={formatShortDate(v.valuedOn, today)}
              trailing={<Money minor={v.valueMinor} currency={account.currency} />}
              accessory={account.archived ? 'none' : 'disclosure'}
              onClick={account.archived ? undefined : () => onOpen(v)}
              aria-label={account.archived ? undefined : `Edit the value from ${formatShortDate(v.valuedOn, today)}`}
            />
          ))}
        </List>
      )}
    </Section>
  )
}

function Transfers({ account }: { account: Account }) {
  const transfers = useRecentTransfers(account.id)
  return (
    <Section title="Latest Transfers" action={{ label: 'See All', to: `/activity?account=${account.id}` }} className="lg:col-span-7">
      {transfers.isError ? (
        <InlineError what="the transfers" onRetry={() => void transfers.refetch()} />
      ) : !transfers.data ? (
        <SkeletonRows count={3} variant="double" />
      ) : transfers.data.length === 0 ? (
        <Card padded className="text-subhead text-label-2">
          No transfers yet. Use Add Money to move money in from another account.
        </Card>
      ) : (
        <List>
          {transfers.data.map((tr) => (
            <TransferRow key={tr.id} tr={tr} />
          ))}
        </List>
      )}
    </Section>
  )
}
