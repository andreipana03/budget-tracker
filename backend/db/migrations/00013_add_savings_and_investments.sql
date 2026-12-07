-- +goose Up
-- Every household has one Savings and one Investments account, created with the household
-- and marked by system_key. Money reaches them only through transfers (the API refuses
-- transactions and subscriptions on them). Investments keeps what went in (transfers in)
-- and what came out (transfers out) apart, plus the value people read off their broker
-- (investment_valuations). DB doc § 6 › Savings and Investments.

ALTER TABLE accounts ADD COLUMN system_key text;

-- 'savings' is a savings account, 'investments' the investment account, and only the
-- predefined Investments account has the investment type.
ALTER TABLE accounts ADD CONSTRAINT accounts_system_key_valid CHECK (
    system_key IS NULL
    OR (system_key = 'savings' AND type = 'savings')
    OR (system_key = 'investments' AND type = 'investment'));
ALTER TABLE accounts ADD CONSTRAINT accounts_investment_is_system CHECK (
    type <> 'investment' OR system_key IS NOT DISTINCT FROM 'investments');

-- One of each per household. They're archived, never deleted.
CREATE UNIQUE INDEX accounts_household_system_key ON accounts (household_id, system_key)
    WHERE system_key IS NOT NULL;

-- What the investments were worth on a day, as read from the broker, in the account's
-- currency. The latest one is the current value; transfers after it adjust it.
CREATE TABLE investment_valuations (
    id           uuid PRIMARY KEY DEFAULT uuid_generate_v7(),
    household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    account_id   uuid NOT NULL,
    currency     text NOT NULL,
    value_minor  bigint NOT NULL,
    -- Read as the value at the end of that day, so transfers on the same day are inside it.
    valued_on    date NOT NULL,
    created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
    row_version  bigint NOT NULL DEFAULT 0,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz,
    CONSTRAINT investment_valuations_value_non_negative CHECK (value_minor >= 0),
    -- Same household, and the account's currency (which then can't change).
    CONSTRAINT investment_valuations_account_fk FOREIGN KEY (account_id, household_id, currency)
        REFERENCES accounts (id, household_id, currency)
);

-- One value per account per day: recording another one that day replaces it.
CREATE UNIQUE INDEX investment_valuations_account_day_key ON investment_valuations (account_id, valued_on)
    WHERE deleted_at IS NULL;
CREATE INDEX investment_valuations_household_sync_idx ON investment_valuations (household_id, row_version);

CREATE TRIGGER investment_valuations_bump_row_version
    BEFORE INSERT OR UPDATE ON investment_valuations
    FOR EACH ROW EXECUTE FUNCTION bump_row_version();

-- +goose StatementBegin
-- Gives a household its Savings and Investments accounts if it doesn't have them yet.
-- Its oldest active savings-type account becomes the Savings account; otherwise a new one
-- is added. New ones are in the home currency, left out of the ≈ total, listed last, and
-- named "Savings" / "Investments" ("Savings 2", … when the name is taken).
CREATE FUNCTION ensure_system_accounts(p_household uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    h     households%ROWTYPE;
    k     record;
    adopt uuid;
    nm    text;
    n     integer;
BEGIN
    SELECT * INTO h FROM households WHERE id = p_household;
    FOR k IN
        SELECT * FROM (VALUES ('savings', 'savings'::account_type, 'Savings', 1000),
                              ('investments', 'investment'::account_type, 'Investments', 1010)) v (key, typ, name, sort)
    LOOP
        CONTINUE WHEN EXISTS (SELECT 1 FROM accounts WHERE household_id = p_household AND system_key = k.key);
        adopt := NULL;
        IF k.key = 'savings' THEN
            SELECT id INTO adopt
              FROM accounts
             WHERE household_id = p_household AND type = 'savings'
               AND deleted_at IS NULL AND archived_at IS NULL
             ORDER BY created_at, id
             LIMIT 1;
        END IF;
        IF adopt IS NOT NULL THEN
            UPDATE accounts SET system_key = k.key, include_in_total = false, sort_order = k.sort WHERE id = adopt;
        ELSE
            nm := k.name;
            n := 1;
            WHILE EXISTS (SELECT 1 FROM accounts
                           WHERE household_id = p_household AND deleted_at IS NULL AND lower(name) = lower(nm)) LOOP
                n := n + 1;
                nm := k.name || ' ' || n;
            END LOOP;
            INSERT INTO accounts (household_id, name, type, currency, opening_balance_on, include_in_total,
                                  sort_order, system_key)
            VALUES (p_household, nm, k.typ, h.home_currency, (now() AT TIME ZONE h.timezone)::date, false,
                    k.sort, k.key);
        END IF;
    END LOOP;
END
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION seed_system_accounts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM ensure_system_accounts(NEW.id);
    RETURN NULL;
END
$$;
-- +goose StatementEnd

CREATE TRIGGER households_seed_system_accounts
    AFTER INSERT ON households
    FOR EACH ROW EXECUTE FUNCTION seed_system_accounts();

-- Existing households get theirs now.
SELECT ensure_system_accounts(id) FROM households;

-- +goose Down
DROP TRIGGER households_seed_system_accounts ON households;
DROP FUNCTION seed_system_accounts();
DROP FUNCTION ensure_system_accounts(uuid);
DROP TABLE investment_valuations;
-- The accounts this migration created (no created_by) go if unused; used Investments
-- accounts become 'other' so 00012's Down can drop the type.
DELETE FROM accounts a
 WHERE a.system_key IS NOT NULL AND a.created_by IS NULL
   AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = a.id)
   AND NOT EXISTS (SELECT 1 FROM recurring_transactions r WHERE r.account_id = a.id)
   AND NOT EXISTS (SELECT 1 FROM transfers tr WHERE tr.from_account_id = a.id OR tr.to_account_id = a.id);
UPDATE accounts SET type = 'other' WHERE type = 'investment';
DROP INDEX accounts_household_system_key;
ALTER TABLE accounts DROP CONSTRAINT accounts_investment_is_system;
ALTER TABLE accounts DROP CONSTRAINT accounts_system_key_valid;
ALTER TABLE accounts DROP COLUMN system_key;
