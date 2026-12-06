-- Accounts (migration 00006) with balances from the account_balances view (00008).

-- name: LedgerListAccounts :many
-- balance_home_minor is ≈ the balance in the home currency at today's rate (NULL when no rate).
SELECT sqlc.embed(a),
       b.balance_minor::bigint AS balance_minor,
       fx_convert_minor(b.balance_minor, a.currency, h.home_currency, sqlc.arg('today')::date)::numeric AS balance_home_minor
  FROM accounts a
  JOIN account_balances b ON b.account_id = a.id
  JOIN households h       ON h.id = a.household_id
 WHERE a.household_id = sqlc.arg('household_id')
   AND a.deleted_at IS NULL
   AND (sqlc.arg('include_archived')::bool OR a.archived_at IS NULL)
 ORDER BY a.sort_order, a.created_at, a.id;

-- name: LedgerGetAccountWithBalance :one
SELECT sqlc.embed(a),
       b.balance_minor::bigint AS balance_minor,
       fx_convert_minor(b.balance_minor, a.currency, h.home_currency, sqlc.arg('today')::date)::numeric AS balance_home_minor
  FROM accounts a
  JOIN account_balances b ON b.account_id = a.id
  JOIN households h       ON h.id = a.household_id
 WHERE a.id = sqlc.arg('id')
   AND a.household_id = sqlc.arg('household_id')
   AND a.deleted_at IS NULL;

-- name: LedgerGetAccount :one
SELECT * FROM accounts
 WHERE id = $1 AND household_id = $2 AND deleted_at IS NULL;

-- name: LedgerFindAccountHousehold :one
-- Who owns an id (deleted rows included), for idempotent creates.
SELECT household_id, deleted_at FROM accounts WHERE id = $1;

-- name: LedgerInsertAccount :one
INSERT INTO accounts (id, household_id, name, type, currency, opening_balance_minor, opening_balance_on,
                      include_in_total, sort_order, created_by)
VALUES (sqlc.arg('id'), sqlc.arg('household_id'), sqlc.arg('name'), sqlc.arg('type'), sqlc.arg('currency'),
        sqlc.arg('opening_balance_minor'), sqlc.arg('opening_balance_on'), sqlc.arg('include_in_total'),
        coalesce(sqlc.narg('sort_order')::int,
                 (SELECT coalesce(max(x.sort_order) + 1, 0) FROM accounts x
                   WHERE x.household_id = sqlc.arg('household_id') AND x.deleted_at IS NULL
                     AND x.system_key IS NULL)),
        sqlc.narg('created_by'))
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: LedgerAccountHasHistory :one
-- Any row at all references the account (deleted ones too: Undo can bring them back).
-- Its currency is then fixed by the composite foreign keys, and deleting it archives it.
SELECT (EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = sqlc.arg('id'))
        OR EXISTS (SELECT 1 FROM recurring_transactions r WHERE r.account_id = sqlc.arg('id'))
        OR EXISTS (SELECT 1 FROM transfers tr
                    WHERE tr.from_account_id = sqlc.arg('id') OR tr.to_account_id = sqlc.arg('id'))
        OR EXISTS (SELECT 1 FROM investment_valuations v WHERE v.account_id = sqlc.arg('id')))::bool AS has_history;

-- name: LedgerUpdateAccount :one
UPDATE accounts
   SET name                  = sqlc.arg('name'),
       type                  = sqlc.arg('type'),
       currency              = sqlc.arg('currency'),
       opening_balance_minor = sqlc.arg('opening_balance_minor'),
       opening_balance_on    = sqlc.arg('opening_balance_on'),
       include_in_total      = sqlc.arg('include_in_total'),
       sort_order            = sqlc.arg('sort_order'),
       archived_at           = CASE WHEN sqlc.arg('archived')::bool THEN coalesce(archived_at, now()) END
 WHERE id = sqlc.arg('id')
   AND household_id = sqlc.arg('household_id')
   AND row_version = sqlc.arg('row_version')
   AND deleted_at IS NULL
RETURNING id;

-- name: LedgerArchiveAccount :exec
UPDATE accounts SET archived_at = coalesce(archived_at, now())
 WHERE id = $1 AND household_id = $2 AND deleted_at IS NULL;

-- name: LedgerSoftDeleteAccount :exec
UPDATE accounts SET deleted_at = now()
 WHERE id = $1 AND household_id = $2 AND deleted_at IS NULL;

-- name: LedgerInvestmentSummaries :many
-- The Investments account's money in and out, kept apart (00013), and its latest recorded
-- value with the transfers dated after it. Like account_balances, only what happened on or
-- after the opening balance date counts; the opening balance is money already invested.
SELECT a.id AS account_id,
       (a.opening_balance_minor
        + coalesce((SELECT sum(tr.to_amount_minor) FROM transfers tr
                     WHERE tr.to_account_id = a.id AND tr.deleted_at IS NULL
                       AND tr.occurred_on >= a.opening_balance_on), 0))::bigint AS invested_minor,
       coalesce((SELECT sum(tr.from_amount_minor) FROM transfers tr
                  WHERE tr.from_account_id = a.id AND tr.deleted_at IS NULL
                    AND tr.occurred_on >= a.opening_balance_on), 0)::bigint AS withdrawn_minor,
       v.value_minor AS valued_minor,
       v.valued_on,
       (coalesce((SELECT sum(tr.to_amount_minor) FROM transfers tr
                   WHERE tr.to_account_id = a.id AND tr.deleted_at IS NULL
                     AND tr.occurred_on >= a.opening_balance_on AND tr.occurred_on > v.valued_on), 0)
        - coalesce((SELECT sum(tr.from_amount_minor) FROM transfers tr
                     WHERE tr.from_account_id = a.id AND tr.deleted_at IS NULL
                       AND tr.occurred_on >= a.opening_balance_on AND tr.occurred_on > v.valued_on), 0))::bigint AS flows_after_minor
  FROM accounts a
  -- The latest value (one per day, so at most one row has no newer one).
  LEFT JOIN investment_valuations v
         ON v.account_id = a.id AND v.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM investment_valuations n
                         WHERE n.account_id = a.id AND n.deleted_at IS NULL AND n.valued_on > v.valued_on)
 WHERE a.household_id = sqlc.arg('household_id')
   AND a.type = 'investment'
   AND a.deleted_at IS NULL;

-- name: LedgerPullBackSystemOpening :exec
-- A transfer dated before Savings' or Investments' opening day would otherwise be history
-- only (DB doc § 6). These two start empty, so while their opening balance is 0 and nothing
-- is hidden before that day, the opening day moves back to the transfer's day.
UPDATE accounts a
   SET opening_balance_on = sqlc.arg('on')::date
 WHERE a.id = ANY (sqlc.arg('ids')::uuid[])
   AND a.household_id = sqlc.arg('household_id')
   AND a.system_key IS NOT NULL
   AND a.opening_balance_minor = 0
   AND a.opening_balance_on > sqlc.arg('on')::date
   AND a.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM transactions t
                    WHERE t.account_id = a.id AND t.deleted_at IS NULL AND t.occurred_on < a.opening_balance_on)
   AND NOT EXISTS (SELECT 1 FROM transfers tr
                    WHERE (tr.from_account_id = a.id OR tr.to_account_id = a.id)
                      AND tr.deleted_at IS NULL AND tr.occurred_on < a.opening_balance_on);
