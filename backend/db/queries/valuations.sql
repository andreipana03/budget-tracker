-- What the Investments account was worth on a day (migration 00013).

-- name: LedgerRecordValuation :one
-- One value per account per day: a second one that day replaces the first.
INSERT INTO investment_valuations (household_id, account_id, currency, value_minor, valued_on, created_by)
VALUES (sqlc.arg('household_id'), sqlc.arg('account_id'), sqlc.arg('currency'), sqlc.arg('value_minor'),
        sqlc.arg('valued_on'), sqlc.narg('created_by'))
ON CONFLICT (account_id, valued_on) WHERE deleted_at IS NULL
DO UPDATE SET value_minor = EXCLUDED.value_minor, currency = EXCLUDED.currency
RETURNING *;

-- name: LedgerListValuations :many
SELECT * FROM investment_valuations
 WHERE account_id = $1 AND household_id = $2 AND deleted_at IS NULL
 ORDER BY valued_on DESC;

-- name: LedgerSoftDeleteValuation :one
UPDATE investment_valuations SET deleted_at = now()
 WHERE id = $1 AND account_id = $2 AND household_id = $3 AND deleted_at IS NULL
RETURNING id;

-- name: LedgerRestoreValuation :one
UPDATE investment_valuations SET deleted_at = NULL
 WHERE id = $1 AND account_id = $2 AND household_id = $3 AND deleted_at IS NOT NULL
RETURNING *;
