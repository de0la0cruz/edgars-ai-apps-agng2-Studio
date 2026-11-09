package lightclient

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/cometbft/cometbft/light"
	"github.com/cometbft/cometbft/light/provider"
	"github.com/cometbft/cometbft/light/store"
)

type verifyError struct {
	code string
	err  error
}

func (e *verifyError) Error() string { return e.code + ": " + e.err.Error() }
func (e *verifyError) Unwrap() error { return e.err }

func fail(code string, err error) error {
	return &verifyError{code: code, err: err}
}

func errorCode(err error) string {
	var typed *verifyError
	if errors.As(err, &typed) {
		return typed.code
	}
	return "LIGHT_CLIENT_INTERNAL_ERROR"
}

type Dependencies struct {
	Factory ProviderFactory
	Store   store.Store
}

type boundProvider struct {
	gateway  Gateway
	provider provider.Provider
}

func Verify(ctx context.Context, policy Policy, request VerifyRequest, policySHA256 string, dependencies Dependencies) (Result, error) {
	base := failedResult(request, policySHA256, "LIGHT_CLIENT_NOT_EXECUTED")
	now, _, err := ValidateRequest(policy, request, policySHA256)
	if err != nil {
		wrapped := fail("LIGHT_CLIENT_INPUT_REJECTED", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	if dependencies.Factory == nil || dependencies.Store == nil {
		wrapped := fail("LIGHT_CLIENT_DEPENDENCY_MISSING", errors.New("provider factory and trusted store required"))
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	preflight, err := MeasureColdSequentialGap(dependencies.Store, request, policy.ProviderTransport.MaxRequestsPerSecond)
	if err != nil {
		wrapped := fail("LIGHT_CLIENT_STORE_INSPECTION_FAILED", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	if preflight.Status == ColdGapExceedsBudgetStatus {
		wrapped := fail(ColdGapExceedsBudgetStatus, fmt.Errorf(
			"trusted height %d to target %d requires at least %d primary HTTP requests and %dms at %d rps; process budget is %dms",
			preflight.TrustedBaseHeight,
			preflight.TargetHeight,
			preflight.MinimumPrimaryHTTPRequests,
			preflight.MinimumPacedMilliseconds,
			preflight.MaxPrimaryRequestsPerSecond,
			preflight.ProcessBudgetMilliseconds,
		))
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	primary, witnesses, err := constructProviders(policy, dependencies.Factory)
	if err != nil {
		wrapped := fail("LIGHT_CLIENT_PROVIDER_CONSTRUCTION_FAILED", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	failWithProviderDiagnostics := func(code string, cause error) (Result, error) {
		base.ProviderDiagnostics = collectProviderDiagnostics(primary, witnesses)
		if providerRetryExhausted(base.ProviderDiagnostics) && (code == "LIGHT_CLIENT_CRYPTOGRAPHIC_VERIFICATION_FAILED" || code == "LIGHT_CLIENT_WITNESS_UNAVAILABLE") {
			code = "LIGHT_CLIENT_PROVIDER_TRANSIENT_EXHAUSTED"
			cause = fmt.Errorf("paced gateway transient retry budget exhausted: %w", cause)
		}
		wrapped := fail(code, cause)
		errorCode := errorCode(wrapped)
		base.ErrorCode = &errorCode
		return base, wrapped
	}
	trustedHash, err := hex.DecodeString(request.Checkpoint.BlockHash)
	if err != nil || len(trustedHash) != 32 {
		wrapped := fail("LIGHT_CLIENT_CHECKPOINT_HASH_INVALID", errors.New("checkpoint block hash must be 32 bytes"))
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	client, err := light.NewClient(
		ctx,
		policy.Chain.ChainID,
		light.TrustOptions{Period: time.Duration(TrustingPeriodSeconds) * time.Second, Height: request.Checkpoint.Height, Hash: trustedHash},
		primary.provider,
		[]provider.Provider{witnesses[0].provider, witnesses[1].provider},
		dependencies.Store,
		light.SequentialVerification(),
		light.MaxClockDrift(time.Duration(policy.Verification.MaxClockDriftSeconds)*time.Second),
		light.ConfirmationFunction(func(string) bool { return false }),
	)
	if err != nil {
		return failWithProviderDiagnostics("LIGHT_CLIENT_INITIALIZATION_FAILED", err)
	}
	verified, err := client.VerifyLightBlockAtHeight(ctx, request.TargetHeight, now)
	if err != nil {
		return failWithProviderDiagnostics("LIGHT_CLIENT_CRYPTOGRAPHIC_VERIFICATION_FAILED", err)
	}
	if providerRetryExhausted(collectProviderDiagnostics(primary, witnesses)) {
		return failWithProviderDiagnostics("LIGHT_CLIENT_PROVIDER_TRANSIENT_EXHAUSTED", errors.New("paced gateway transient retry budget exhausted"))
	}
	target, err := evidenceFromLightBlock(verified, primary.gateway)
	if err != nil {
		return failWithProviderDiagnostics("LIGHT_CLIENT_RESULT_INVALID", err)
	}
	witnessEvidence := make([]HeaderEvidence, 0, 2)
	for index, witness := range witnesses {
		block, fetchErr := witness.provider.LightBlock(ctx, request.TargetHeight)
		if fetchErr != nil {
			return failWithProviderDiagnostics("LIGHT_CLIENT_WITNESS_UNAVAILABLE", fmt.Errorf("witness %d: %w", index, fetchErr))
		}
		if validateErr := block.ValidateBasic(policy.Chain.ChainID); validateErr != nil {
			return failWithProviderDiagnostics("LIGHT_CLIENT_WITNESS_MALFORMED", fmt.Errorf("witness %d: %w", index, validateErr))
		}
		if commitErr := block.ValidatorSet.VerifyCommitLightAllSignatures(policy.Chain.ChainID, block.Commit.BlockID, block.Height, block.Commit); commitErr != nil {
			return failWithProviderDiagnostics("LIGHT_CLIENT_WITNESS_SIGNATURE_INVALID", fmt.Errorf("witness %d: %w", index, commitErr))
		}
		observed, evidenceErr := evidenceFromLightBlock(block, witness.gateway)
		if evidenceErr != nil {
			return failWithProviderDiagnostics("LIGHT_CLIENT_WITNESS_MALFORMED", evidenceErr)
		}
		if !sameEvidence(target, observed) {
			return failWithProviderDiagnostics("LIGHT_CLIENT_WITNESS_DISAGREEMENT", fmt.Errorf("witness %d disagrees with verified target", index))
		}
		witnessEvidence = append(witnessEvidence, observed)
	}
	if len(witnessEvidence) != 2 {
		return failWithProviderDiagnostics("LIGHT_CLIENT_FEWER_WITNESSES", errors.New("both witnesses must answer and agree"))
	}
	result := successfulResult(request, policySHA256, target, witnessEvidence)
	result.ProviderDiagnostics = collectProviderDiagnostics(primary, witnesses)
	return result, nil
}

func constructProviders(policy Policy, factory ProviderFactory) (boundProvider, []boundProvider, error) {
	var primary boundProvider
	witnesses := make([]boundProvider, 0, 2)
	for _, gateway := range policy.Gateways {
		delegate, err := factory(gateway, policy.Chain.ChainID, policy.ProviderTransport)
		if err != nil {
			return boundProvider{}, nil, err
		}
		wrapped, err := NewReadOnlyProvider(gateway.DomainID, delegate)
		if err != nil {
			return boundProvider{}, nil, err
		}
		candidate := boundProvider{gateway: gateway, provider: wrapped}
		if gateway.Role == "primary" {
			primary = candidate
		} else {
			witnesses = append(witnesses, candidate)
		}
	}
	if primary.provider == nil || len(witnesses) != 2 {
		return boundProvider{}, nil, errors.New("one primary and two witnesses required after construction")
	}
	return primary, witnesses, nil
}

func collectProviderDiagnostics(primary boundProvider, witnesses []boundProvider) []ProviderDiagnostic {
	providers := append([]boundProvider{primary}, witnesses...)
	diagnostics := make([]ProviderDiagnostic, 0)
	for _, candidate := range providers {
		source, ok := candidate.provider.(providerDiagnosticsSource)
		if !ok {
			continue
		}
		diagnostics = append(diagnostics, source.ProviderDiagnostics()...)
	}
	return diagnostics
}

func providerRetryExhausted(diagnostics []ProviderDiagnostic) bool {
	for _, diagnostic := range diagnostics {
		if diagnostic.RetryExhausted {
			return true
		}
	}
	return false
}

func sameEvidence(left, right HeaderEvidence) bool {
	return left.Height == right.Height &&
		left.BlockHash == right.BlockHash &&
		left.AppHash == right.AppHash &&
		left.ValidatorsHash == right.ValidatorsHash &&
		left.NextValidatorsHash == right.NextValidatorsHash
}
