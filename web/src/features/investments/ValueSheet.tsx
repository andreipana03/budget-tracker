import { useRef, useState } from 'react'

import { Button, List, ResponsiveSheet, SectionFooter, useToast } from '@/components/ui'
import { rowClasses } from '@/components/ui/row-classes'
import { errorMessage, formErrors } from '@/features/auth/field-errors'
import { ActionRow, DateRow, Groups, ListError } from '@/features/settings/parts'
import { useResetOnOpen } from '@/features/settings/use-reset-on-open'
import { currencySymbol, formatShortDate, parseAmount, toAmountInput, useRegion } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useValuationMutations, type Valuation } from './useInvestments'

const FIELDS = ['valueMinor', 'valuedOn'] as const

/**
 * Update Value: what the investments are worth on a day, as the broker shows it. One
 * value per day, so saving another for the same day replaces it. Opened on a recorded
 * value, it edits that day's value and offers Delete Value (with Undo).
 */
export function ValueSheet({
  open,
  onOpenChange,
  accountId,
  currency,
  today,
  valuation,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  accountId: string
  currency: string
  today: string
  /** The recorded value being edited; null for a new one. */
  valuation: Valuation | null
}) {
  const region = useRegion()
  const toast = useToast()
  const { record, remove, restore } = useValuationMutations(accountId)
  const inputRef = useRef<HTMLInputElement>(null)
  const initialText = valuation ? toAmountInput(valuation.valueMinor, currency, { region }) : ''
  const [text, setText] = useState(initialText)
  const [day, setDay] = useState(valuation?.valuedOn ?? today)
  const [errors, setErrors] = useState<{ valueMinor?: string; valuedOn?: string; form?: string }>({})

  useResetOnOpen(open, () => {
    setText(valuation ? toAmountInput(valuation.valueMinor, currency, { region }) : '')
    setDay(valuation?.valuedOn ?? today)
    setErrors({})
  })

  const editing = valuation !== null
  const minor = parseAmount(text, currency)
  const busy = record.isPending || remove.isPending
  const dirty = text !== initialText || day !== (valuation?.valuedOn ?? today)
  const canSave = minor !== null && Boolean(day) && dirty && !busy

  const submit = () => {
    if (!canSave || minor === null) return
    record.mutate(
      { valueMinor: minor, valuedOn: day },
      {
        onSuccess: () => {
          onOpenChange(false)
          toast.show({ title: 'Value saved' })
        },
        onError: (e) => {
          const mapped = formErrors(e, FIELDS)
          setErrors({ ...mapped.fields, form: mapped.form })
        },
      },
    )
  }

  const doDelete = () => {
    if (!valuation) return
    remove.mutate(valuation.id, {
      onSuccess: () => {
        onOpenChange(false)
        toast.show({
          title: 'Value deleted',
          action: {
            label: 'Undo',
            onClick: () =>
              restore.mutate(valuation.id, {
                onError: (e) => toast.show({ title: errorMessage(e) }),
              }),
          },
        })
      },
      onError: (e) => setErrors({ form: errorMessage(e) }),
    })
  }

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Edit Value' : 'Update Value'}
      confirmLabel="Save Value"
      confirmVerb="save"
      onConfirm={submit}
      confirmDisabled={!canSave}
      isDirty={dirty}
      discardTitle="Discard this value?"
      initialFocus={inputRef}
      footerLeading={
        editing ? (
          <Button variant="destructive" onClick={doDelete} disabled={busy} className="lg:rounded-[8px] lg:px-4">
            Delete Value
          </Button>
        ) : undefined
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Groups>
          <div>
            <List>
              <div className={cn(rowClasses({ hasLeading: false }), 'cursor-text')}>
                <label htmlFor="investments-value" className="flex-none text-body">
                  Worth
                </label>
                <span className="min-w-0 flex-1" />
                <input
                  ref={inputRef}
                  id="investments-value"
                  inputMode="decimal"
                  enterKeyHint="done"
                  autoComplete="off"
                  placeholder="0"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value)
                    setErrors({})
                  }}
                  aria-invalid={text !== '' && minor === null ? true : undefined}
                  className="w-32 min-w-0 border-0 bg-transparent p-0 text-right text-label tabular-nums outline-none placeholder:text-placeholder"
                />
                <span className="flex-none text-body text-label-2">{currencySymbol(currency, { region })}</span>
              </div>
              {editing ? (
                <div className={rowClasses({ hasLeading: false })}>
                  <span className="flex-none text-body">On</span>
                  <span className="min-w-0 flex-1" />
                  <span className="text-label-2">{formatShortDate(day, today)}</span>
                </div>
              ) : (
                <DateRow
                  label="On"
                  value={day}
                  max={today}
                  onChange={(e) => {
                    setDay(e.target.value)
                    setErrors({})
                  }}
                />
              )}
            </List>
            {text !== '' && minor === null ? (
              <ListError>Enter an amount like 1.250,50.</ListError>
            ) : errors.valueMinor || errors.valuedOn ? (
              <ListError>{errors.valueMinor ?? errors.valuedOn}</ListError>
            ) : (
              <SectionFooter>
                What your investments are worth that day, as your broker shows it. Transfers after it are added until you
                update it again.
              </SectionFooter>
            )}
          </div>

          {errors.form && <ListError>{errors.form}</ListError>}

          {editing && (
            <List className="lg:hidden">
              <ActionRow destructive onClick={doDelete} disabled={busy}>
                Delete Value
              </ActionRow>
            </List>
          )}
        </Groups>
        <button type="submit" hidden />
      </form>
    </ResponsiveSheet>
  )
}
