-- +goose NO TRANSACTION
-- +goose Up
-- The predefined Investments account (00013) gets its own account type. A new enum value
-- can't be used in the transaction that adds it, so this runs on its own, outside one.
ALTER TYPE account_type ADD VALUE IF NOT EXISTS 'investment' BEFORE 'other';

-- +goose Down
-- Postgres can't drop one enum value: rebuild the type without it.
UPDATE accounts SET type = 'other' WHERE type = 'investment';
ALTER TABLE accounts ALTER COLUMN type DROP DEFAULT;
ALTER TYPE account_type RENAME TO account_type_old;
CREATE TYPE account_type AS ENUM ('cash', 'bank', 'credit_card', 'savings', 'other');
ALTER TABLE accounts ALTER COLUMN type TYPE account_type USING type::text::account_type;
ALTER TABLE accounts ALTER COLUMN type SET DEFAULT 'bank';
DROP TYPE account_type_old;
