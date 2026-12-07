package api

import (
	"context"
	"math"
	"net/http"
	"testing"
	"time"

	"github.com/andreipana03/budget-tracker/backend/internal/api/gen"
	"github.com/andreipana03/budget-tracker/backend/internal/testdb"
)

// Integration tests for the predefined Savings and Investments accounts (migration 00013,
// DB doc § 6). Same 2033 calendar as ledger_test.go: today is Tue 2033-03-15.

// systemAccounts returns the household's Savings and Investments accounts.
func (e *ledgerTEnv) systemAccounts() (savings, investments gen.Account) {
	e.t.Helper()
	var list gen.AccountList
	e.must(http.StatusOK, http.MethodGet, "/accounts?includeArchived=true", nil, &list)
	for _, a := range list.Items {
		switch {
		case a.SystemKey == nil:
		case *a.SystemKey == "savings":
			savings = a
		case *a.SystemKey == "investments":
			investments = a
		}
	}
	if savings.SystemKey == nil || investments.SystemKey == nil {
		e.t.Fatalf("missing Savings or Investments in %+v", list.Items)
	}
	return savings, investments
}

func accountUpdate(a gen.Account) map[string]any {
	return map[string]any{
		"name": a.Name, "type": a.Type, "currency": a.Currency, "openingBalanceMinor": a.OpeningBalanceMinor,
		"openingBalanceOn": a.OpeningBalanceOn.Format(time.DateOnly), "includeInTotal": a.IncludeInTotal,
		"sortOrder": a.SortOrder, "archived": a.Archived, "rowVersion": a.RowVersion,
	}
}

func TestSystemAccountsComeWithTheHousehold(t *testing.T) {
	e := ledgerTSetup(t)
	ing := e.account("ING", "RON", 100000)
	savings, investments := e.systemAccounts()
	ledgerTEq(t, "savings name", savings.Name, "Savings")
	ledgerTEq(t, "savings type", savings.Type, gen.AccountTypeSavings)
	ledgerTEq(t, "investments name", investments.Name, "Investments")
	ledgerTEq(t, "investments type", investments.Type, gen.AccountTypeInvestment)
	ledgerTEq(t, "home currency", investments.Currency, "RON")
	ledgerTEq(t, "not in total", savings.IncludeInTotal || investments.IncludeInTotal, false)
	ledgerTEq(t, "savings has no investment summary", savings.Investment == nil, true)
	ledgerTEq(t, "investments summary", investments.Investment != nil && investments.Investment.ValueMinor == nil, true)

	// Listed after the accounts people add, even ones added later.
	var cash gen.Account
	e.must(http.StatusCreated, http.MethodPost, "/accounts", map[string]any{"name": "Cash", "type": "cash", "currency": "RON"}, &cash)
	var list gen.AccountList
	e.must(http.StatusOK, http.MethodGet, "/accounts", nil, &list)
	ledgerTEq(t, "order", list.Items[0].Name+","+list.Items[1].Name+","+list.Items[2].Name+","+list.Items[3].Name,
		"ING,Cash,Savings,Investments")

	// Money in Savings isn't in the ≈ total.
	e.transfer(ing.Id, savings.Id, "2033-03-10", 25000, nil)
	e.must(http.StatusOK, http.MethodGet, "/accounts", nil, &list)
	ledgerTEq(t, "total without savings", list.TotalHomeMinor, int64(75000))
	ledgerTEq(t, "savings balance", e.balances()["Savings"], int64(25000))
}

func TestSystemAccountsTakeTransfersOnly(t *testing.T) {
	e := ledgerTSetup(t)
	ing := e.account("ING", "RON", 100000)
	savings, investments := e.systemAccounts()
	for _, a := range []gen.Account{savings, investments} {
		apiErr := e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPost, "/transactions", map[string]any{
			"kind": "income", "occurredOn": "2033-03-10", "categoryId": e.category("other_income"), "accountId": a.Id,
			"amountMinor": 500, "currency": "RON",
		})
		ledgerTEq(t, a.Name+" field", (*apiErr.Fields)[0].Code, "transfers_only")
		e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPost, "/subscriptions", map[string]any{
			"kind": "expense", "title": "Broker fee", "amountMinor": 500, "currency": "RON", "accountId": a.Id,
			"categoryId": e.category("other"), "frequency": "monthly", "startsOn": "2033-03-20",
		})
	}
	// Moving a transaction onto Savings is refused too.
	tx := e.expense(ing.Id, e.category("groceries"), "2033-03-10", 1000, "RON", nil)
	e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPut, "/transactions/"+tx.Id.String(), map[string]any{
		"kind": "expense", "occurredOn": "2033-03-10", "categoryId": e.category("groceries"), "accountId": savings.Id,
		"amountMinor": 1000, "currency": "RON", "rowVersion": tx.RowVersion,
	})
}

func TestSystemAccountsKeepTheirType(t *testing.T) {
	e := ledgerTSetup(t)
	savings, investments := e.systemAccounts()

	// Nobody gets a second one.
	for _, typ := range []string{"savings", "investment"} {
		apiErr := e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPost, "/accounts",
			map[string]any{"name": "Another " + typ, "type": typ, "currency": "RON"})
		ledgerTEq(t, typ+" reserved", (*apiErr.Fields)[0].Code, "reserved")
	}
	ing := e.account("ING", "RON", 0)
	up := accountUpdate(ing)
	up["type"] = "savings"
	e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPut, "/accounts/"+ing.Id.String(), up)

	// They keep their type, but can be renamed.
	up = accountUpdate(investments)
	up["type"] = "bank"
	apiErr := e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPut, "/accounts/"+investments.Id.String(), up)
	ledgerTEq(t, "locked", (*apiErr.Fields)[0].Code, "locked")
	up["type"], up["name"] = "investment", "Broker"
	var renamed gen.Account
	e.must(http.StatusOK, http.MethodPut, "/accounts/"+investments.Id.String(), up, &renamed)
	ledgerTEq(t, "renamed", renamed.Name, "Broker")

	// What was already invested can't be negative.
	up = accountUpdate(renamed)
	up["openingBalanceMinor"] = -1
	apiErr = e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPut, "/accounts/"+investments.Id.String(), up)
	ledgerTEq(t, "negative", (*apiErr.Fields)[0].Code, "negative")

	// Delete archives them, even unused; they can come back.
	var res gen.DeleteResult
	e.must(http.StatusOK, http.MethodDelete, "/accounts/"+savings.Id.String(), nil, &res)
	ledgerTEq(t, "archived", res.Outcome, gen.DeleteResultOutcomeArchived)
	savings, _ = e.systemAccounts()
	ledgerTEq(t, "still there, archived", savings.Archived, true)
	up = accountUpdate(savings)
	up["archived"] = false
	e.must(http.StatusOK, http.MethodPut, "/accounts/"+savings.Id.String(), up, &savings)
	ledgerTEq(t, "unarchived", savings.Archived, false)
}

func TestInvestmentsInOutAndValue(t *testing.T) {
	e := ledgerTSetup(t)
	ing := e.account("ING", "RON", 500000)
	_, inv := e.systemAccounts()
	path := "/accounts/" + inv.Id.String()

	// Opening on today (15 Mar): an earlier transfer moves the opening day back, so it counts.
	up := accountUpdate(inv)
	up["openingBalanceOn"] = "2033-03-15"
	e.must(http.StatusOK, http.MethodPut, path, up, &inv)
	e.transfer(ing.Id, inv.Id, "2033-03-05", 100000, nil)
	e.transfer(ing.Id, inv.Id, "2033-03-08", 50000, nil)
	e.transfer(inv.Id, ing.Id, "2033-03-10", 30000, nil) // a withdrawal: not taken off what was invested

	_, inv = e.systemAccounts()
	ledgerTEq(t, "opening day moved back", inv.OpeningBalanceOn.Format(time.DateOnly), "2033-03-05")
	s := inv.Investment
	ledgerTEq(t, "invested", s.InvestedMinor, int64(150000))
	ledgerTEq(t, "withdrawn", s.WithdrawnMinor, int64(30000))
	ledgerTEq(t, "still in", inv.BalanceMinor, int64(120000))
	ledgerTEq(t, "no value yet", s.ValueMinor == nil && s.GainMinor == nil && s.GainBasisPoints == nil, true)

	// A value on the 9th; the withdrawal after it lowers today's value, not the gain.
	var v gen.Valuation
	e.must(http.StatusCreated, http.MethodPost, path+"/valuations", map[string]any{"valueMinor": 150000, "valuedOn": "2033-03-09"}, &v)
	e.must(http.StatusCreated, http.MethodPost, path+"/valuations", map[string]any{"valueMinor": 160000, "valuedOn": "2033-03-09"}, &v)
	var vals gen.ValuationList
	e.must(http.StatusOK, http.MethodGet, path+"/valuations", nil, &vals)
	ledgerTEq(t, "one value per day", len(vals.Items), 1)
	ledgerTEq(t, "replaced", vals.Items[0].ValueMinor, int64(160000))

	_, inv = e.systemAccounts()
	s = inv.Investment
	ledgerTEq(t, "valued", *s.ValuedMinor, int64(160000))
	ledgerTEq(t, "valued on", s.ValuedOn.Format(time.DateOnly), "2033-03-09")
	ledgerTEq(t, "value now", *s.ValueMinor, int64(130000)) // 160 000 − 30 000 withdrawn on the 10th
	ledgerTEq(t, "gain", *s.GainMinor, int64(10000))        // 130 000 + 30 000 − 150 000
	ledgerTEq(t, "gain %", *s.GainBasisPoints, int64(667))  // 6.67 %
	ledgerTEq(t, "same on PUT", inv.Investment.ValueMinor != nil, true)

	// A later value without new transfers: a loss.
	e.must(http.StatusCreated, http.MethodPost, path+"/valuations", map[string]any{"valueMinor": 100000}, &v)
	ledgerTEq(t, "defaults to today", v.ValuedOn.Format(time.DateOnly), "2033-03-15")
	_, inv = e.systemAccounts()
	ledgerTEq(t, "loss", *inv.Investment.GainMinor, int64(-20000))
	ledgerTEq(t, "loss %", *inv.Investment.GainBasisPoints, int64(-1333))

	// Delete + Undo; a value recorded for that day in between blocks the Undo.
	e.must(http.StatusNoContent, http.MethodDelete, path+"/valuations/"+v.Id.String(), nil, nil)
	_, inv = e.systemAccounts()
	ledgerTEq(t, "back to the 9th", *inv.Investment.ValueMinor, int64(130000))
	e.must(http.StatusOK, http.MethodPost, path+"/valuations/"+v.Id.String()+"/restore", nil, &v)
	e.must(http.StatusNoContent, http.MethodDelete, path+"/valuations/"+v.Id.String(), nil, nil)
	e.must(http.StatusCreated, http.MethodPost, path+"/valuations", map[string]any{"valueMinor": 1}, nil)
	e.fails(http.StatusConflict, "valuation_exists", http.MethodPost, path+"/valuations/"+v.Id.String()+"/restore", nil)

	// Rules.
	e.fails(http.StatusUnprocessableEntity, "validation_failed", http.MethodPost, path+"/valuations",
		map[string]any{"valueMinor": 1, "valuedOn": "2033-03-16"})
	e.fails(http.StatusUnprocessableEntity, "not_investment_account", http.MethodPost, "/accounts/"+ing.Id.String()+"/valuations",
		map[string]any{"valueMinor": 1})
	e.fails(http.StatusNotFound, "not_found", http.MethodDelete, path+"/valuations/"+ing.Id.String(), nil)

	// Recorded values lock the currency like any other history.
	_, inv = e.systemAccounts()
	up = accountUpdate(inv)
	up["currency"] = "EUR"
	e.fails(http.StatusConflict, "account_currency_locked", http.MethodPut, path, up)

	// Another household can't see or touch it.
	other := ledgerTEnvFor(t, e.pool, testdb.NewHousehold(t, e.pool))
	other.fails(http.StatusNotFound, "not_found", http.MethodGet, path+"/valuations", nil)
	other.fails(http.StatusNotFound, "not_found", http.MethodDelete, path+"/valuations/"+v.Id.String(), nil)
}

// ensure_system_accounts adopts an existing savings account and avoids taken names.
func TestEnsureSystemAccountsAdoptsAndRenames(t *testing.T) {
	pool := testdb.Pool(t)
	f := testdb.NewHousehold(t, pool)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	// As if the household predated migration 00013 and had a "Piggy" savings account and
	// a bank account called "Investments".
	exec(`DELETE FROM accounts WHERE household_id = $1`, f.HouseholdID)
	exec(`INSERT INTO accounts (household_id, name, type, currency) VALUES ($1, 'Piggy', 'savings', 'RON'),
	                                                                       ($1, 'Investments', 'bank', 'RON')`, f.HouseholdID)
	exec(`SELECT ensure_system_accounts($1)`, f.HouseholdID)
	exec(`SELECT ensure_system_accounts($1)`, f.HouseholdID) // harmless twice

	rows, err := pool.Query(ctx, `SELECT name, type::text, coalesce(system_key, ''), include_in_total
	                                FROM accounts WHERE household_id = $1 ORDER BY name`, f.HouseholdID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var name, typ, key string
		var inTotal bool
		if err := rows.Scan(&name, &typ, &key, &inTotal); err != nil {
			t.Fatal(err)
		}
		got = append(got, name+"/"+typ+"/"+key+"/"+map[bool]string{true: "total", false: "-"}[inTotal])
	}
	want := []string{"Investments/bank//total", "Investments 2/investment/investments/-", "Piggy/savings/savings/-"}
	if len(got) != len(want) {
		t.Fatalf("accounts = %v, want %v", got, want)
	}
	for i := range want {
		ledgerTEq(t, "account", got[i], want[i])
	}
}

func TestRatioBasisPoints(t *testing.T) {
	for _, c := range []struct{ num, den, want int64 }{
		{10000, 150000, 667}, {-20000, 150000, -1333}, {1, 20000, 1}, {-1, 20000, -1}, {0, 5, 0},
		{1, 3, 3333}, {2, 3, 6667},
		{1_000_000_000_000_000, 1, math.MaxInt64}, {-1_000_000_000_000_000, 1, math.MinInt64}, // 10^19 doesn't fit
	} {
		ledgerTEq(t, "bps", ratioBasisPoints(c.num, c.den), c.want)
	}
}
