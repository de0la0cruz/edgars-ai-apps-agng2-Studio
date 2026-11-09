package lightclient

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/cometbft/cometbft/light/provider"
	"github.com/cometbft/cometbft/types"
)

func dependencySet(policy Policy, perDomain map[string]*mapProvider) Dependencies {
	return Dependencies{
		Factory: func(gateway Gateway, _ string, _ ProviderTransportPolicy) (provider.Provider, error) {
			candidate := perDomain[gateway.DomainID]
			if candidate == nil {
				return nil, errors.New("provider absent")
			}
			return candidate, nil
		},
		Store: NewMemoryStore(policy.Chain.ChainID, policy.Chain.GenesisSHA256),
	}
}

func providersForBlocks(chainID string, blocks map[int64]*types.LightBlock) map[string]*mapProvider {
	return map[string]*mapProvider{
		"local":          {chainID: chainID, blocks: blocks, errors: map[int64]error{}},
		"air":            {chainID: chainID, blocks: blocks, errors: map[int64]error{}},
		"linode-chicago": {chainID: chainID, blocks: blocks, errors: map[int64]error{}},
	}
}

func cloneBlock(t *testing.T, block *types.LightBlock) *types.LightBlock {
	t.Helper()
	protoBlock, err := block.ToProto()
	if err != nil {
		t.Fatal(err)
	}
	cloned, err := types.LightBlockFromProto(protoBlock)
	if err != nil {
		t.Fatal(err)
	}
	return cloned
}

func assertFailClosed(t *testing.T, result Result, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("expected verification failure")
	}
	if result.CompleteLightClient || result.ProductInclusionProven || result.Gate4Pass || result.Green || result.Live {
		t.Fatalf("failure promoted proof or live state: %+v", result)
	}
	if result.Status != "COMPLETE_LIGHT_CLIENT_VERIFICATION_FAILED_CLOSED" || result.ErrorCode == nil {
		t.Fatalf("untyped failure result: %+v", result)
	}
}

func TestSequentialVerificationSucceedsAcrossValidatorTransitionAndBothWitnesses(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	request := validRequest(policy, blocks, start)
	result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencySet(policy, providersForBlocks(policy.Chain.ChainID, blocks)))
	if err != nil {
		t.Fatal(err)
	}
	if !result.CompleteLightClient || result.WitnessResponseCount != 2 || result.Target == nil || result.Target.Height != 3 {
		t.Fatalf("complete sequential result missing: %+v", result)
	}
	if result.AdapterNonce != request.AdapterNonce || result.AdapterInputSHA256 != request.AdapterInputSHA256 || result.Target.DomainID != "local" || result.Target.Role != "primary" {
		t.Fatalf("adapter binding or primary identity missing: %+v", result)
	}
	if result.Witnesses[0].Role != "witness" || result.Witnesses[1].Role != "witness" {
		t.Fatalf("witness roles missing: %+v", result.Witnesses)
	}
	if result.ProductInclusionProven || result.Gate4Pass || result.Green || result.Live {
		t.Fatalf("header verification widened proof: %+v", result)
	}
}

func TestVerifiedStorePersistsAndSecondSameTargetSkipsPrimaryWalk(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	providers := providersForBlocks(policy.Chain.ChainID, blocks)
	storeRoot := t.TempDir()
	firstHandle, err := OpenDiskStore(storeRoot, policy.Chain.ChainID, policy.Chain.GenesisSHA256)
	if err != nil {
		t.Fatal(err)
	}
	trackedFirst := &pruneTrackingStore{Store: firstHandle.Store}
	dependencies := dependencySet(policy, providers)
	dependencies.Store = trackedFirst
	request := validRequest(policy, blocks, start)

	first, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencies)
	if err != nil || !first.CompleteLightClient {
		t.Fatalf("first verification failed: result=%+v err=%v", first, err)
	}
	if err := firstHandle.Close(); err != nil {
		t.Fatal(err)
	}
	secondHandle, err := OpenDiskStore(storeRoot, policy.Chain.ChainID, policy.Chain.GenesisSHA256)
	if err != nil {
		t.Fatal(err)
	}
	defer secondHandle.Close()
	if _, err := secondHandle.Store.LightBlock(request.TargetHeight); err != nil {
		t.Fatalf("verified target was not persisted: %v", err)
	}
	trackedSecond := &pruneTrackingStore{Store: secondHandle.Store}
	dependencies.Store = trackedSecond
	intermediateCalls := providers["local"].calls[2]
	second, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencies)
	if err != nil || !second.CompleteLightClient {
		t.Fatalf("second verification failed: result=%+v err=%v", second, err)
	}
	if providers["local"].calls[2] != intermediateCalls {
		t.Fatalf("second same-target verification repeated the primary walk: before=%d after=%d", intermediateCalls, providers["local"].calls[2])
	}
	for _, size := range append(trackedFirst.pruneSizes, trackedSecond.pruneSizes...) {
		if size == 0 {
			t.Fatalf("verification destructively pruned the persistent store: first=%v second=%v", trackedFirst.pruneSizes, trackedSecond.pruneSizes)
		}
	}
}

func TestProviderFailureDoesNotDeletePreviouslyVerifiedBlocks(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	providers := providersForBlocks(policy.Chain.ChainID, blocks)
	store := NewMemoryStore(policy.Chain.ChainID, policy.Chain.GenesisSHA256)
	dependencies := dependencySet(policy, providers)
	dependencies.Store = store
	request := validRequest(policy, blocks, start)

	if result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencies); err != nil || !result.CompleteLightClient {
		t.Fatalf("initial verification failed: result=%+v err=%v", result, err)
	}
	providers["linode-chicago"].errors[request.TargetHeight] = provider.ErrNoResponse
	result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencies)
	assertFailClosed(t, result, err)
	if _, err := store.LightBlock(request.TargetHeight); err != nil {
		t.Fatalf("provider failure deleted prior trusted target: %v", err)
	}
}

func TestExecutedVerifierHonorsExactTrustBoundary(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	inside := validRequest(policy, blocks, start)
	inside.NowUTC = start.Add(86400*time.Second - time.Nanosecond).Format(time.RFC3339Nano)
	result, err := Verify(context.Background(), policy, inside, inside.PolicySHA256, dependencySet(policy, providersForBlocks(policy.Chain.ChainID, blocks)))
	if err != nil || !result.CompleteLightClient {
		t.Fatalf("inside exact boundary failed: result=%+v err=%v", result, err)
	}
	atBoundary := validRequest(policy, blocks, start)
	atBoundary.NowUTC = start.Add(86400 * time.Second).Format(time.RFC3339Nano)
	result, err = Verify(context.Background(), policy, atBoundary, atBoundary.PolicySHA256, dependencySet(policy, providersForBlocks(policy.Chain.ChainID, blocks)))
	assertFailClosed(t, result, err)
}

func TestSequentialVerificationRequiresEveryIntermediateHeader(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	providers := providersForBlocks(policy.Chain.ChainID, blocks)
	for _, candidate := range providers {
		copyMap := map[int64]*types.LightBlock{1: blocks[1], 3: blocks[3]}
		candidate.blocks = copyMap
	}
	result, err := Verify(context.Background(), policy, validRequest(policy, blocks, start), strings.Repeat("d", 64), dependencySet(policy, providers))
	assertFailClosed(t, result, err)
}

func TestWrongCheckpointHashFailsClosed(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	request := validRequest(policy, blocks, start)
	request.Checkpoint.BlockHash = strings.Repeat("a", 64)
	result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencySet(policy, providersForBlocks(policy.Chain.ChainID, blocks)))
	assertFailClosed(t, result, err)
}

func TestBadPrimaryCommitAndValidatorSetFailClosed(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	for _, mutation := range []string{"signature", "validator-set"} {
		t.Run(mutation, func(t *testing.T) {
			policy := validPolicy()
			blocks := testBlocks(policy.Chain.ChainID, start)
			primaryBlocks := map[int64]*types.LightBlock{1: blocks[1], 2: blocks[2], 3: cloneBlock(t, blocks[3])}
			if mutation == "signature" {
				primaryBlocks[3].Commit.Signatures[0].Signature[0] ^= 0xff
			} else {
				primaryBlocks[3].ValidatorSet = deterministicKeys("unbound", 4).validators()
			}
			providers := providersForBlocks(policy.Chain.ChainID, blocks)
			providers["local"].blocks = primaryBlocks
			request := validRequest(policy, blocks, start)
			result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencySet(policy, providers))
			assertFailClosed(t, result, err)
			for domain, candidate := range providers {
				if candidate.reportCalls != 0 {
					t.Fatalf("%s evidence broadcast delegate called %d times", domain, candidate.reportCalls)
				}
			}
		})
	}
}

func TestNonIncreasingAndFutureHeadersFailClosed(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	for _, variant := range []string{"non-increasing", "future"} {
		t.Run(variant, func(t *testing.T) {
			policy := validPolicy()
			keys := deterministicKeys("stable", 4)
			vals := keys.validators()
			blocks := map[int64]*types.LightBlock{}
			blocks[1] = signedLightBlock(policy.Chain.ChainID, 1, start, keys, vals, vals, "app-1", types.BlockID{})
			secondTime := start.Add(-time.Minute)
			if variant == "future" {
				secondTime = start.Add(2 * time.Hour)
			}
			blocks[2] = signedLightBlock(policy.Chain.ChainID, 2, secondTime, keys, vals, vals, "app-2", types.BlockID{Hash: blocks[1].Hash()})
			blocks[3] = signedLightBlock(policy.Chain.ChainID, 3, secondTime.Add(time.Minute), keys, vals, vals, "app-3", types.BlockID{Hash: blocks[2].Hash()})
			request := validRequest(policy, blocks, start)
			request.NowUTC = start.Add(10 * time.Minute).Format(time.RFC3339Nano)
			result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencySet(policy, providersForBlocks(policy.Chain.ChainID, blocks)))
			assertFailClosed(t, result, err)
		})
	}
}

func TestEitherWitnessUnavailableOrDisagreeingFailsClosed(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	for _, variant := range []string{"unavailable", "disagreeing", "wrong-chain"} {
		t.Run(variant, func(t *testing.T) {
			policy := validPolicy()
			blocks := testBlocks(policy.Chain.ChainID, start)
			providers := providersForBlocks(policy.Chain.ChainID, blocks)
			switch variant {
			case "unavailable":
				providers["linode-chicago"].errors[3] = provider.ErrNoResponse
			case "disagreeing":
				keys := deterministicKeys("set-b", 4)
				vals := keys.validators()
				alternate := signedLightBlock(policy.Chain.ChainID, 3, start.Add(2*time.Minute), keys, vals, vals, "different-app", types.BlockID{Hash: blocks[2].Hash()})
				providers["linode-chicago"].blocks = map[int64]*types.LightBlock{1: blocks[1], 2: blocks[2], 3: alternate}
			case "wrong-chain":
				providers["linode-chicago"].chainID = "wrong-chain"
			}
			request := validRequest(policy, blocks, start)
			result, err := Verify(context.Background(), policy, request, request.PolicySHA256, dependencySet(policy, providers))
			assertFailClosed(t, result, err)
		})
	}
}

func TestStoredCheckpointHashMismatchFailsClosed(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	request := validRequest(policy, blocks, start)
	store := NewMemoryStore(policy.Chain.ChainID, policy.Chain.GenesisSHA256)
	keysA := deterministicKeys("set-a", 4)
	keysB := deterministicKeys("set-b", 4)
	wrong := signedLightBlock(policy.Chain.ChainID, 1, start, keysA, keysA.validators(), keysB.validators(), "wrong-app", types.BlockID{})
	if err := store.SaveLightBlock(wrong); err != nil {
		t.Fatal(err)
	}
	providers := providersForBlocks(policy.Chain.ChainID, blocks)
	deps := dependencySet(policy, providers)
	deps.Store = store
	result, err := Verify(context.Background(), policy, request, request.PolicySHA256, deps)
	assertFailClosed(t, result, err)
}

func TestStaticHelperOrBooleanCannotSatisfyVerifier(t *testing.T) {
	policy := validPolicy()
	policy.Enabled = false
	policy.Status = "SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND"
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	blocks := testBlocks(policy.Chain.ChainID, start)
	result, err := Verify(context.Background(), policy, validRequest(policy, blocks, start), strings.Repeat("d", 64), dependencySet(policy, providersForBlocks(policy.Chain.ChainID, blocks)))
	assertFailClosed(t, result, err)
}
