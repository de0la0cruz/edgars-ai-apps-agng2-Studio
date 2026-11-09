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
	primary, witnesses, err := constructProviders(policy, dependencies.Factory)
	if err != nil {
		wrapped := fail("LIGHT_CLIENT_PROVIDER_CONSTRUCTION_FAILED", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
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
		wrapped := fail("LIGHT_CLIENT_INITIALIZATION_FAILED", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	defer client.Cleanup()
	verified, err := client.VerifyLightBlockAtHeight(ctx, request.TargetHeight, now)
	if err != nil {
		wrapped := fail("LIGHT_CLIENT_CRYPTOGRAPHIC_VERIFICATION_FAILED", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	target, err := evidenceFromLightBlock(verified, primary.gateway)
	if err != nil {
		wrapped := fail("LIGHT_CLIENT_RESULT_INVALID", err)
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	witnessEvidence := make([]HeaderEvidence, 0, 2)
	for index, witness := range witnesses {
		block, fetchErr := witness.provider.LightBlock(ctx, request.TargetHeight)
		if fetchErr != nil {
			wrapped := fail("LIGHT_CLIENT_WITNESS_UNAVAILABLE", fmt.Errorf("witness %d: %w", index, fetchErr))
			code := errorCode(wrapped)
			base.ErrorCode = &code
			return base, wrapped
		}
		if validateErr := block.ValidateBasic(policy.Chain.ChainID); validateErr != nil {
			wrapped := fail("LIGHT_CLIENT_WITNESS_MALFORMED", fmt.Errorf("witness %d: %w", index, validateErr))
			code := errorCode(wrapped)
			base.ErrorCode = &code
			return base, wrapped
		}
		if commitErr := block.ValidatorSet.VerifyCommitLightAllSignatures(policy.Chain.ChainID, block.Commit.BlockID, block.Height, block.Commit); commitErr != nil {
			wrapped := fail("LIGHT_CLIENT_WITNESS_SIGNATURE_INVALID", fmt.Errorf("witness %d: %w", index, commitErr))
			code := errorCode(wrapped)
			base.ErrorCode = &code
			return base, wrapped
		}
		observed, evidenceErr := evidenceFromLightBlock(block, witness.gateway)
		if evidenceErr != nil {
			wrapped := fail("LIGHT_CLIENT_WITNESS_MALFORMED", evidenceErr)
			code := errorCode(wrapped)
			base.ErrorCode = &code
			return base, wrapped
		}
		if !sameEvidence(target, observed) {
			wrapped := fail("LIGHT_CLIENT_WITNESS_DISAGREEMENT", fmt.Errorf("witness %d disagrees with verified target", index))
			code := errorCode(wrapped)
			base.ErrorCode = &code
			return base, wrapped
		}
		witnessEvidence = append(witnessEvidence, observed)
	}
	if len(witnessEvidence) != 2 {
		wrapped := fail("LIGHT_CLIENT_FEWER_WITNESSES", errors.New("both witnesses must answer and agree"))
		code := errorCode(wrapped)
		base.ErrorCode = &code
		return base, wrapped
	}
	return successfulResult(request, policySHA256, target, witnessEvidence), nil
}

func constructProviders(policy Policy, factory ProviderFactory) (boundProvider, []boundProvider, error) {
	var primary boundProvider
	witnesses := make([]boundProvider, 0, 2)
	for _, gateway := range policy.Gateways {
		delegate, err := factory(gateway, policy.Chain.ChainID)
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

func sameEvidence(left, right HeaderEvidence) bool {
	return left.Height == right.Height &&
		left.BlockHash == right.BlockHash &&
		left.AppHash == right.AppHash &&
		left.ValidatorsHash == right.ValidatorsHash &&
		left.NextValidatorsHash == right.NextValidatorsHash
}
