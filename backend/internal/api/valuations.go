package api

import (
	"context"
	"fmt"
	"math"
	"math/big"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/andreipana03/budget-tracker/backend/internal/api/gen"
	"github.com/andreipana03/budget-tracker/backend/internal/apierr"
	"github.com/andreipana03/budget-tracker/backend/internal/dbx"
	"github.com/andreipana03/budget-tracker/backend/internal/store"
)

// Savings and Investments (DB doc § 6): every household has one of each (system_key),
// moved only by transfers. Investments keeps money in and money out apart and compares
// them with the value people record from their broker (investment_valuations).

// investmentSummary works out the Investments numbers from one LedgerInvestmentSummaries row.
func investmentSummary(r store.LedgerInvestmentSummariesRow) gen.InvestmentSummary {
	out := gen.InvestmentSummary{InvestedMinor: r.InvestedMinor, WithdrawnMinor: r.WithdrawnMinor}
	if r.ValuedMinor == nil || r.ValuedOn == nil {
		return out
	}
	value := *r.ValuedMinor + r.FlowsAfterMinor
	gain := value + r.WithdrawnMinor - r.InvestedMinor
	out.ValuedMinor = r.ValuedMinor
	out.ValuedOn = apiDatePtr(r.ValuedOn)
	out.ValueMinor = &value
	out.GainMinor = &gain
	if r.InvestedMinor > 0 {
		out.GainBasisPoints = ptr(ratioBasisPoints(gain, r.InvestedMinor))
	}
	return out
}

// ratioBasisPoints is num / den × 10 000, rounded half away from zero (den > 0). big.Int
// because amounts up to 10^15 times 10^4 overflow int64.
func ratioBasisPoints(num, den int64) int64 {
	n := new(big.Int).Mul(big.NewInt(num), big.NewInt(20000)) // 2 × 10 000 × num
	d := big.NewInt(2 * den)
	if num < 0 {
		n.Sub(n, big.NewInt(den))
	} else {
		n.Add(n, big.NewInt(den))
	}
	n.Quo(n, d) // truncates toward zero
	switch {
	case n.IsInt64():
		return n.Int64()
	case n.Sign() > 0:
		return math.MaxInt64
	default:
		return math.MinInt64
	}
}

// attachInvestments fills in Account.Investment on the Investments account, if it's in accounts.
func attachInvestments(ctx context.Context, q *store.Queries, household uuid.UUID, accounts []gen.Account) error {
	has := false
	for _, a := range accounts {
		if a.Type == gen.AccountTypeInvestment {
			has = true
		}
	}
	if !has {
		return nil
	}
	rows, err := q.LedgerInvestmentSummaries(ctx, household)
	if err != nil {
		return fmt.Errorf("investment summaries: %w", err)
	}
	for _, r := range rows {
		for i := range accounts {
			if accounts[i].Id == r.AccountID {
				accounts[i].Investment = ptr(investmentSummary(r))
			}
		}
	}
	return nil
}

func ledgerValuation(v store.InvestmentValuation) gen.Valuation {
	return gen.Valuation{
		Id: v.ID, ValueMinor: v.ValueMinor, ValuedOn: apiDate(v.ValuedOn), RowVersion: v.RowVersion, CreatedAt: v.CreatedAt,
	}
}

// investmentAccount loads the account in the path and checks it's the Investments account.
func investmentAccount(ctx context.Context, q *store.Queries, household, id uuid.UUID) (store.Account, error) {
	a, err := q.LedgerGetAccount(ctx, store.LedgerGetAccountParams{ID: id, HouseholdID: household})
	if dbx.IsNoRows(err) {
		return a, apierr.NotFound("account")
	}
	if err != nil {
		return a, fmt.Errorf("get account: %w", err)
	}
	if a.Type != store.AccountTypeInvestment {
		return a, apierr.Unprocessable("not_investment_account", "Only the Investments account has a value to record.")
	}
	return a, nil
}

// ListValuations returns the values recorded for the Investments account, newest first.
func (s *Server) ListValuations(ctx context.Context, request gen.ListValuationsRequestObject) (gen.ListValuationsResponseObject, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	a, err := investmentAccount(ctx, s.q, p.HouseholdID, request.Id)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.LedgerListValuations(ctx, store.LedgerListValuationsParams{AccountID: a.ID, HouseholdID: p.HouseholdID})
	if err != nil {
		return nil, fmt.Errorf("list valuations: %w", err)
	}
	out := gen.ValuationList{Items: make([]gen.Valuation, 0, len(rows))}
	for _, v := range rows {
		out.Items = append(out.Items, ledgerValuation(v))
	}
	return gen.ListValuations200JSONResponse(out), nil
}

// RecordValuation saves what the investments are worth on a day (replacing that day's value).
func (s *Server) RecordValuation(ctx context.Context, request gen.RecordValuationRequestObject) (gen.RecordValuationResponseObject, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	if request.Body == nil {
		return nil, apierr.BadRequest("bad_request", "The request needs a body.")
	}
	body := *request.Body
	var out gen.Valuation
	err = dbx.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := store.New(tx)
		h, err := s.loadHousehold(ctx, q, p.HouseholdID)
		if err != nil {
			return err
		}
		a, err := investmentAccount(ctx, q, h.ID, request.Id)
		if err != nil {
			return err
		}
		var errs []apierr.FieldError
		if body.ValueMinor < 0 {
			errs = append(errs, apierr.Field("valueMinor", "too_small", "Enter zero or more."))
		} else if amountTooLarge(body.ValueMinor) {
			errs = append(errs, tooLargeField("valueMinor"))
		}
		on := h.Today
		if body.ValuedOn != nil {
			on = dayFromAPI(*body.ValuedOn)
		}
		if on.After(h.Today) {
			errs = append(errs, apierr.Field("valuedOn", "future", "Pick today or an earlier day."))
		}
		if err := ledgerErrs(errs); err != nil {
			return err
		}
		v, err := q.LedgerRecordValuation(ctx, store.LedgerRecordValuationParams{
			HouseholdID: h.ID, AccountID: a.ID, Currency: a.Currency, ValueMinor: body.ValueMinor, ValuedOn: on,
			CreatedBy: &p.UserID,
		})
		if err != nil {
			return err
		}
		out = ledgerValuation(v)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return gen.RecordValuation201JSONResponse(out), nil
}

// DeleteValuation soft-deletes a recorded value (Undo restores it).
func (s *Server) DeleteValuation(ctx context.Context, request gen.DeleteValuationRequestObject) (gen.DeleteValuationResponseObject, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	_, err = s.q.LedgerSoftDeleteValuation(ctx, store.LedgerSoftDeleteValuationParams{
		ID: request.ValuationId, AccountID: request.Id, HouseholdID: p.HouseholdID,
	})
	if dbx.IsNoRows(err) {
		return nil, apierr.NotFound("value")
	}
	if err != nil {
		return nil, fmt.Errorf("delete valuation: %w", err)
	}
	return gen.DeleteValuation204Response{}, nil
}

// RestoreValuation undoes a delete.
func (s *Server) RestoreValuation(ctx context.Context, request gen.RestoreValuationRequestObject) (gen.RestoreValuationResponseObject, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	v, err := s.q.LedgerRestoreValuation(ctx, store.LedgerRestoreValuationParams{
		ID: request.ValuationId, AccountID: request.Id, HouseholdID: p.HouseholdID,
	})
	if dbx.IsNoRows(err) {
		return nil, apierr.NotFound("value")
	}
	if err != nil {
		return nil, err
	}
	return gen.RestoreValuation200JSONResponse(ledgerValuation(v)), nil
}

// pickTransfersOnly reports Savings and Investments, which take transfers only, on a
// transaction's or subscription's account field. keep allows the account a row being
// edited already uses (a savings account adopted with older interest entries).
func pickTransfersOnly(a store.Account, field string, keep bool, errs *[]apierr.FieldError) {
	if a.SystemKey != nil && !keep {
		*errs = append(*errs, apierr.Field(field, "transfers_only",
			"Savings and Investments only take transfers. Use Transfer to move money in or out."))
	}
}
