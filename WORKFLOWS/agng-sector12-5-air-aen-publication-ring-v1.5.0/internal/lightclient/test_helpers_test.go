package lightclient

import (
	"context"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"
	"time"

	cmtversion "github.com/cometbft/cometbft/api/cometbft/version/v1"
	"github.com/cometbft/cometbft/crypto"
	"github.com/cometbft/cometbft/crypto/ed25519"
	"github.com/cometbft/cometbft/crypto/tmhash"
	"github.com/cometbft/cometbft/light/provider"
	"github.com/cometbft/cometbft/types"
	cmttime "github.com/cometbft/cometbft/types/time"
	"github.com/cometbft/cometbft/version"
)

type testKeys []crypto.PrivKey

func deterministicKeys(prefix string, count int) testKeys {
	keys := make(testKeys, count)
	for index := range keys {
		keys[index] = ed25519.GenPrivKeyFromSecret([]byte(fmt.Sprintf("agng-%s-%d", prefix, index)))
	}
	return keys
}

func (keys testKeys) validators() *types.ValidatorSet {
	validators := make([]*types.Validator, len(keys))
	for index, key := range keys {
		validators[index] = types.NewValidator(key.PubKey(), 10)
	}
	return types.NewValidatorSet(validators)
}

func signedLightBlock(chainID string, height int64, blockTime time.Time, keys testKeys, validators, nextValidators *types.ValidatorSet, appLabel string, lastBlockID types.BlockID) *types.LightBlock {
	header := &types.Header{
		Version:            cmtversion.Consensus{Block: version.BlockProtocol, App: 0},
		ChainID:            chainID,
		Height:             height,
		Time:               blockTime,
		LastBlockID:        lastBlockID,
		ValidatorsHash:     validators.Hash(),
		NextValidatorsHash: nextValidators.Hash(),
		DataHash:           types.Txs(nil).Hash(),
		AppHash:            tmhash.Sum([]byte(appLabel)),
		ConsensusHash:      tmhash.Sum([]byte("consensus")),
		LastResultsHash:    tmhash.Sum([]byte(fmt.Sprintf("results-%d", height))),
		ProposerAddress:    validators.Validators[0].Address,
	}
	blockID := types.BlockID{Hash: header.Hash(), PartSetHeader: types.PartSetHeader{Total: 1, Hash: tmhash.Sum([]byte(fmt.Sprintf("parts-%d", height)))}}
	signatures := make([]types.CommitSig, len(keys))
	for _, key := range keys {
		address := key.PubKey().Address()
		validatorIndex, _ := validators.GetByAddress(address)
		vote := &types.Vote{
			ValidatorAddress: address,
			ValidatorIndex:   validatorIndex,
			Height:           height,
			Round:            1,
			Timestamp:        cmttime.Canonical(blockTime),
			Type:             types.PrecommitType,
			BlockID:          blockID,
		}
		protoVote := vote.ToProto()
		vote.Signature, _ = key.Sign(types.VoteSignBytes(chainID, protoVote))
		vote.ExtensionSignature, _ = key.Sign(types.VoteExtensionSignBytes(chainID, protoVote))
		signatures[validatorIndex] = vote.CommitSig()
	}
	return &types.LightBlock{
		SignedHeader: &types.SignedHeader{Header: header, Commit: &types.Commit{Height: height, Round: 1, BlockID: blockID, Signatures: signatures}},
		ValidatorSet: validators,
	}
}

func testBlocks(chainID string, start time.Time) map[int64]*types.LightBlock {
	keysA := deterministicKeys("set-a", 4)
	keysB := deterministicKeys("set-b", 4)
	valsA := keysA.validators()
	valsB := keysB.validators()
	blocks := map[int64]*types.LightBlock{}
	blocks[1] = signedLightBlock(chainID, 1, start, keysA, valsA, valsB, "app-1", types.BlockID{})
	blocks[2] = signedLightBlock(chainID, 2, start.Add(time.Minute), keysB, valsB, valsB, "app-2", types.BlockID{Hash: blocks[1].Hash()})
	blocks[3] = signedLightBlock(chainID, 3, start.Add(2*time.Minute), keysB, valsB, valsB, "app-3", types.BlockID{Hash: blocks[2].Hash()})
	return blocks
}

type mapProvider struct {
	chainID     string
	blocks      map[int64]*types.LightBlock
	errors      map[int64]error
	calls       map[int64]int
	reportCalls int
}

func (p *mapProvider) ChainID() string { return p.chainID }

func (p *mapProvider) LightBlock(_ context.Context, height int64) (*types.LightBlock, error) {
	if p.calls == nil {
		p.calls = map[int64]int{}
	}
	p.calls[height]++
	if err := p.errors[height]; err != nil {
		return nil, err
	}
	if height == 0 {
		heights := make([]int, 0, len(p.blocks))
		for candidate := range p.blocks {
			heights = append(heights, int(candidate))
		}
		sort.Ints(heights)
		if len(heights) == 0 {
			return nil, provider.ErrLightBlockNotFound
		}
		height = int64(heights[len(heights)-1])
	}
	block := p.blocks[height]
	if block == nil {
		return nil, provider.ErrLightBlockNotFound
	}
	return block, nil
}

func (p *mapProvider) ReportEvidence(context.Context, types.Evidence) error {
	p.reportCalls++
	return nil
}

func validPolicy() Policy {
	return Policy{
		SchemaVersion: "1.0",
		DocumentClass: "SECTOR12_5_COMPLETE_LIGHT_CLIENT_POLICY",
		Status:        "OWNER_BOUND_COMPLETE_LIGHT_CLIENT_POLICY",
		Enabled:       true,
		Chain:         ChainIdentity{ChainID: ExpectedChainID, GenesisSHA256: "1b3de54f8cb9133464915ff37d0733b1b684ad55bb9db8b2b37fa82171d37f89"},
		Verification: VerificationPolicy{
			Mode: "SEQUENTIAL", TrustingPeriodSeconds: TrustingPeriodSeconds, MaxClockDriftSeconds: 10,
			PrimaryRequired: 1, WitnessesRequired: 2, FailClosedOnExpiry: true,
			FailClosedOnDisagreement: true, FailClosedOnFewerWitnesses: true, DenyDestructiveReset: true,
		},
		ProviderTransport: ProviderTransportPolicy{
			MaxRequestsPerSecond:  ProviderMaxRequestsPerSecond,
			MaxInFlight:           ProviderMaxInFlight,
			TransientHTTPStatuses: []int{429, 502, 504},
			MaxAttempts:           ProviderMaxAttempts,
			BackoffMilliseconds:   []int{125, 250},
		},
		Gateways: []Gateway{
			{DomainID: "local", Role: "primary", BaseURL: "https://local.example/rpc", Public: true, ReadOnly: true},
			{DomainID: "air", Role: "witness", BaseURL: "https://air.example/rpc", Public: true, ReadOnly: true},
			{DomainID: "linode-chicago", Role: "witness", BaseURL: "https://linode.example/rpc", Public: true, ReadOnly: true},
		},
		TransactionIngress: TransactionIngress{SeparateFromReadGateways: true},
		Store:              StorePolicy{Private: true, NamespaceByChainAndGenesis: true},
	}
}

func validRequest(policy Policy, blocks map[int64]*types.LightBlock, start time.Time) VerifyRequest {
	return VerifyRequest{
		SchemaVersion: "1.0", DocumentClass: "SECTOR12_5_COMPLETE_LIGHT_CLIENT_REQUEST",
		AdapterNonce: strings.Repeat("a", 64), AdapterInputSHA256: strings.Repeat("b", 64),
		PolicySHA256: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
		Chain:        policy.Chain,
		Checkpoint: TrustedCheckpoint{
			Height: 1, BlockHash: hex.EncodeToString(blocks[1].Hash()), AcceptedAtUTC: start.Format(time.RFC3339Nano),
			OwnerAcceptanceReceiptSHA256: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
		},
		TargetHeight: 3, NowUTC: start.Add(10 * time.Minute).Format(time.RFC3339Nano), StoreDirectory: "/private/tmp/agng-light-client-test",
		ProcessBudgetMilliseconds: 5000,
	}
}
