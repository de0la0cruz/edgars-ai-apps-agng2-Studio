package lightclient

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/cometbft/cometbft/light/provider"
	lightstore "github.com/cometbft/cometbft/light/store"
)

func TestColdSequentialGapMeasuresPacedLowerBound(t *testing.T) {
	store := NewMemoryStore(ExpectedChainID, strings.Repeat("1", 64))
	request := VerifyRequest{
		Checkpoint:                TrustedCheckpoint{Height: 60183},
		TargetHeight:              74818,
		ProcessBudgetMilliseconds: MaxProcessBudgetMilliseconds,
	}
	measurement, err := MeasureColdSequentialGap(store, request, ProviderMaxRequestsPerSecond)
	if err != nil {
		t.Fatal(err)
	}
	if measurement.Status != ColdGapExceedsBudgetStatus || measurement.ColdGapHeights != 14635 || measurement.MinimumPrimaryHTTPRequests != 29270 || measurement.MinimumPacedMilliseconds != 3658625 {
		t.Fatalf("unexpected cold-gap measurement: %+v", measurement)
	}
}

func TestColdSequentialGapUsesPersistedTargetWithoutWalk(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	store := NewMemoryStore(policy.Chain.ChainID, policy.Chain.GenesisSHA256)
	if err := store.SaveLightBlock(blocks[3]); err != nil {
		t.Fatal(err)
	}
	request := validRequest(policy, blocks, start)
	measurement, err := MeasureColdSequentialGap(store, request, ProviderMaxRequestsPerSecond)
	if err != nil {
		t.Fatal(err)
	}
	if measurement.Status != TrustedTargetReuseStatus || !measurement.TargetAlreadyTrusted || measurement.TrustedBaseHeight != request.TargetHeight || measurement.MinimumPrimaryHTTPRequests != 0 {
		t.Fatalf("persisted target was not reused: %+v", measurement)
	}
}

func TestImpossibleColdGapFailsBeforeProviderConstruction(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	request := validRequest(policy, blocks, start)
	request.TargetHeight = request.Checkpoint.Height + 1000
	request.ProcessBudgetMilliseconds = MinProcessBudgetMilliseconds
	constructed := 0
	dependencies := Dependencies{
		Factory: func(Gateway, string, ProviderTransportPolicy) (provider.Provider, error) {
			constructed++
			return nil, errors.New("must not construct a provider")
		},
		Store: NewMemoryStore(policy.Chain.ChainID, policy.Chain.GenesisSHA256),
	}
	result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencies)
	if err == nil || result.ErrorCode == nil || *result.ErrorCode != ColdGapExceedsBudgetStatus {
		t.Fatalf("cold-gap preflight did not fail closed: result=%+v err=%v", result, err)
	}
	if constructed != 0 {
		t.Fatalf("provider constructed before cold-gap rejection: %d", constructed)
	}
}

type pruneTrackingStore struct {
	lightstore.Store
	pruneSizes []uint16
}

func (s *pruneTrackingStore) Prune(size uint16) error {
	s.pruneSizes = append(s.pruneSizes, size)
	return s.Store.Prune(size)
}
