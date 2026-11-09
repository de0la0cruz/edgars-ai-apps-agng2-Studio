// Package app implements the D1A ABCI++ state machine: empty blocks by default,
// plus one admitted typed no-principal canary state-transition.
package app

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"

	abci "github.com/cometbft/cometbft/abci/types"
)

const (
	// ApplicationVersion is the consensus-visible version of this state machine.
	// Version 2 admits the typed no-principal canary registry.
	ApplicationVersion uint64 = ApplicationVersionCanary

	// CodeTransactionsDisabled is returned for every non-canary transaction ingress.
	CodeTransactionsDisabled uint32 = 1
	// CodeQueriesDisabled is returned for non-canary query paths.
	CodeQueriesDisabled uint32 = 2

	applicationName = "agng-aen-d1a-empty-block-app+canary-v1"
	genesisDomain   = "agng/aen/d1a/genesis/v1"
	stateDomain     = "agng/aen/d1a/app-state/v2"

	txDisabledLog    = "transactions disabled in D1A except typed canary"
	queryDisabledLog = "application queries disabled in D1A except canary effect readback"
)

var (
	// ErrTransactionsDisabled is returned if non-canary transaction bytes reach a
	// method that cannot safely express rejection through an ABCI response code.
	ErrTransactionsDisabled = errors.New("AEN D1A transactions are disabled")
	// ErrInvalidRequest marks a malformed or protocol-inconsistent ABCI call.
	ErrInvalidRequest = errors.New("invalid AEN D1A ABCI request")
	// ErrPendingCommit prevents two blocks from being staged concurrently.
	ErrPendingCommit = errors.New("AEN D1A block is already pending commit")
	// ErrNoPendingBlock prevents a commit without a finalized empty block.
	ErrNoPendingBlock = errors.New("AEN D1A has no pending block to commit")
)

// Config is the immutable identity and storage contract for one application.
type Config struct {
	ChainID         string
	InitialHeight   int64
	GenesisAppState []byte
	StateRoot       *os.Root
	StateName       string
	// CanaryAuthorityPublicKey is the sole ed25519 public key allowed to sign
	// canary transactions. When nil or wrong length, every canary is unauthorized.
	// Prefer CanaryAuthority for production ONE_SHOT_EFFECT_SCOPED binding.
	CanaryAuthorityPublicKey ed25519.PublicKey
	// CanaryAuthority is the full effect-scoped one-shot authority (preferred).
	// When non-nil, PublicKey, AllowedEffectID, and AllowedPayloadDigest bind.
	CanaryAuthority *CanaryAuthority
}

// State is the small durable application state snapshot (excluding canary map).
// Returned byte slices are defensive copies and cannot mutate the application.
type State struct {
	Height    int64
	AppHash   []byte
	BlockHash []byte
}

// Application accepts empty blocks and at most one typed canary transaction per block.
// FinalizeBlock stages the next state in memory and Commit is the sole persistence boundary.
type Application struct {
	mu                 sync.Mutex
	config             Config
	genesisState       GenesisAppState
	genesisHash        []byte
	genesisAppStateHex string
	committed          DurableState
	pending            *DurableState
	stateRoot          *os.Root
	stateFileName      string
}

// CometBFT v1.0.1 defines exactly 14 methods on this interface. Keeping this
// assertion local makes an upstream interface change a compile-time failure.
var _ abci.Application = (*Application)(nil)

// NewApplication validates the immutable identity and loads a previously
// committed state. A missing state file means height zero; it is not created
// until Commit.
func NewApplication(config Config) (*Application, error) {
	if config.ChainID != CanonicalChainID {
		return nil, fmt.Errorf("%w: chain ID must equal the canonical D1A identity", ErrInvalidRequest)
	}
	if config.InitialHeight != CanonicalInitialHeight {
		return nil, fmt.Errorf("%w: initial height must equal the canonical D1A height", ErrInvalidRequest)
	}
	if config.StateRoot == nil || config.StateName == "" {
		return nil, fmt.Errorf("%w: descriptor-relative state location is required", ErrInvalidRequest)
	}
	if config.CanaryAuthority != nil {
		if len(config.CanaryAuthority.PublicKey) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("%w: canary authority public key must be %d bytes", ErrInvalidRequest, ed25519.PublicKeySize)
		}
		if config.CanaryAuthority.Mode != CanaryAuthorityModeOneShotEffectScoped {
			return nil, fmt.Errorf("%w: canary authority mode must be %s", ErrInvalidRequest, CanaryAuthorityModeOneShotEffectScoped)
		}
		if err := validateEffectID(config.CanaryAuthority.AllowedEffectID); err != nil {
			return nil, fmt.Errorf("%w: canary authority allowedEffectId invalid", ErrInvalidRequest)
		}
		if err := validateLowerHex(config.CanaryAuthority.AllowedPayloadDigest, sha256.Size); err != nil {
			return nil, fmt.Errorf("%w: canary authority allowedPayloadDigest invalid", ErrInvalidRequest)
		}
		// Keep the legacy key field synchronized for callers that only inspect it.
		config.CanaryAuthorityPublicKey = bytes.Clone(config.CanaryAuthority.PublicKey)
	} else if config.CanaryAuthorityPublicKey != nil && len(config.CanaryAuthorityPublicKey) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("%w: canary authority public key must be %d bytes", ErrInvalidRequest, ed25519.PublicKeySize)
	}

	genesisState, canonicalGenesis, err := ParseGenesisAppState(config.GenesisAppState)
	if err != nil {
		return nil, err
	}
	if genesisState.ChainID != config.ChainID {
		return nil, fmt.Errorf("%w: chain ID does not match genesis application state", ErrInvalidRequest)
	}
	config.GenesisAppState = canonicalGenesis
	genesisHash := GenesisHash(config.ChainID, config.InitialHeight, config.GenesisAppState)
	committed, err := loadState(config.StateRoot, config.StateName, config.ChainID, config.InitialHeight, genesisHash)
	if err != nil {
		return nil, err
	}

	return &Application{
		config:             config,
		genesisState:       genesisState,
		genesisHash:        genesisHash,
		genesisAppStateHex: GenesisAppStateDigestHex(config.GenesisAppState),
		committed:          committed,
		stateRoot:          config.StateRoot,
		stateFileName:      config.StateName,
	}, nil
}

// GenesisHash deterministically binds the chain ID, initial height, and exact
// genesis application bytes. Length framing prevents concatenation ambiguity.
func GenesisHash(chainID string, initialHeight int64, genesisAppState []byte) []byte {
	return framedHash(genesisDomain, []byte(chainID), int64Bytes(initialHeight), genesisAppState)
}

// State returns the current committed height/hash state, excluding any block
// staged by FinalizeBlock but not yet persisted by Commit.
func (app *Application) State() State {
	app.mu.Lock()
	defer app.mu.Unlock()
	return State{
		Height:    app.committed.Height,
		AppHash:   bytes.Clone(app.committed.AppHash),
		BlockHash: bytes.Clone(app.committed.BlockHash),
	}
}

// CanaryEffect returns a committed canary record by effect ID, if present.
func (app *Application) CanaryEffect(effectID string) (CanaryEffectRecord, bool) {
	app.mu.Lock()
	defer app.mu.Unlock()
	record, ok := app.committed.CanaryEffects[effectID]
	return record, ok
}

// Info returns only the durable application state used by CometBFT handshake
// and replay logic.
func (app *Application) Info(context.Context, *abci.InfoRequest) (*abci.InfoResponse, error) {
	app.mu.Lock()
	defer app.mu.Unlock()
	return &abci.InfoResponse{
		Data:             applicationName,
		Version:          "2",
		AppVersion:       ApplicationVersion,
		LastBlockHeight:  app.committed.Height,
		LastBlockAppHash: bytes.Clone(app.committed.AppHash),
	}, nil
}

// Query exposes canary effect readback only.
func (app *Application) Query(_ context.Context, request *abci.QueryRequest) (*abci.QueryResponse, error) {
	app.mu.Lock()
	defer app.mu.Unlock()
	if request == nil {
		return &abci.QueryResponse{
			Code:      CodeQueriesDisabled,
			Log:       queryDisabledLog,
			Height:    app.committed.Height,
			Codespace: "aen_d1a",
		}, nil
	}
	path := request.Path
	if strings.HasPrefix(path, CanaryQueryPathPrefix) {
		effectID := strings.TrimPrefix(path, CanaryQueryPathPrefix)
		if effectID == "" {
			return &abci.QueryResponse{
				Code:      CodeCanaryUnknownQuery,
				Log:       "missing canary effect id",
				Height:    app.committed.Height,
				Codespace: "aen_d1a",
			}, nil
		}
		record, ok := app.committed.CanaryEffects[effectID]
		if !ok {
			return &abci.QueryResponse{
				Code:      CodeCanaryUnknownQuery,
				Log:       "canary effect not found",
				Height:    app.committed.Height,
				Codespace: "aen_d1a",
			}, nil
		}
		value, err := json.Marshal(record)
		if err != nil {
			return nil, fmt.Errorf("encode canary query value: %w", err)
		}
		return &abci.QueryResponse{
			Code:      0,
			Log:       "canary effect",
			Height:    app.committed.Height,
			Key:       []byte(effectID),
			Value:     value,
			Codespace: "aen_d1a",
		}, nil
	}
	return &abci.QueryResponse{
		Code:      CodeQueriesDisabled,
		Log:       queryDisabledLog,
		Height:    app.committed.Height,
		Codespace: "aen_d1a",
	}, nil
}

// CheckTx admits only a fully validated typed canary transaction.
func (app *Application) CheckTx(_ context.Context, request *abci.CheckTxRequest) (*abci.CheckTxResponse, error) {
	if request == nil {
		return &abci.CheckTxResponse{
			Code:      CodeTransactionsDisabled,
			Log:       txDisabledLog,
			Codespace: "aen_d1a",
		}, nil
	}
	app.mu.Lock()
	authority := bytes.Clone(app.config.CanaryAuthorityPublicKey)
	genesisHex := app.genesisAppStateHex
	effects := cloneCanaryEffects(app.committed.CanaryEffects)
	oneShot := app.committed.CanaryOneShotConsumed
	app.mu.Unlock()

	code, log := app.validateCanaryTx(request.Tx, authority, genesisHex, effects, oneShot)
	return &abci.CheckTxResponse{
		Code:      code,
		Log:       log,
		Codespace: "aen_d1a",
	}, nil
}

// InitChain validates the immutable genesis identity and performs no durable
// write. The genesis hash remains the height-zero application hash.
func (app *Application) InitChain(_ context.Context, request *abci.InitChainRequest) (*abci.InitChainResponse, error) {
	if request == nil {
		return nil, fmt.Errorf("%w: InitChain request is nil", ErrInvalidRequest)
	}
	app.mu.Lock()
	defer app.mu.Unlock()
	if request.ChainId != app.config.ChainID {
		return nil, fmt.Errorf("%w: InitChain chain ID mismatch", ErrInvalidRequest)
	}
	if request.InitialHeight != app.config.InitialHeight {
		return nil, fmt.Errorf("%w: InitChain initial height mismatch", ErrInvalidRequest)
	}
	_, canonicalGenesis, err := ParseGenesisAppState(request.AppStateBytes)
	if err != nil || !bytes.Equal(canonicalGenesis, app.config.GenesisAppState) {
		return nil, fmt.Errorf("%w: InitChain application state mismatch", ErrInvalidRequest)
	}
	if err := validateGenesisValidator(request, app.genesisState.SelfBondIdentityCommitment.ConsensusPublicKeyFingerprintSHA256); err != nil {
		return nil, err
	}
	if app.committed.Height != 0 {
		return nil, fmt.Errorf("%w: InitChain cannot replace committed state", ErrInvalidRequest)
	}
	return &abci.InitChainResponse{AppHash: bytes.Clone(app.genesisHash)}, nil
}

// PrepareProposal retains at most one valid canary transaction and drops all others.
func (app *Application) PrepareProposal(_ context.Context, request *abci.PrepareProposalRequest) (*abci.PrepareProposalResponse, error) {
	if request == nil || len(request.Txs) == 0 {
		return &abci.PrepareProposalResponse{Txs: nil}, nil
	}
	app.mu.Lock()
	authority := bytes.Clone(app.config.CanaryAuthorityPublicKey)
	genesisHex := app.genesisAppStateHex
	effects := cloneCanaryEffects(app.committed.CanaryEffects)
	oneShot := app.committed.CanaryOneShotConsumed
	app.mu.Unlock()

	for _, tx := range request.Txs {
		code, _ := app.validateCanaryTx(tx, authority, genesisHex, effects, oneShot)
		if code == 0 {
			return &abci.PrepareProposalResponse{Txs: [][]byte{bytes.Clone(tx)}}, nil
		}
	}
	return &abci.PrepareProposalResponse{Txs: nil}, nil
}

// ProcessProposal accepts empty blocks and blocks with exactly one valid canary tx.
func (app *Application) ProcessProposal(_ context.Context, request *abci.ProcessProposalRequest) (*abci.ProcessProposalResponse, error) {
	if request == nil {
		return &abci.ProcessProposalResponse{Status: abci.PROCESS_PROPOSAL_STATUS_REJECT}, nil
	}
	if len(request.Txs) == 0 {
		return &abci.ProcessProposalResponse{Status: abci.PROCESS_PROPOSAL_STATUS_ACCEPT}, nil
	}
	if len(request.Txs) != 1 {
		return &abci.ProcessProposalResponse{Status: abci.PROCESS_PROPOSAL_STATUS_REJECT}, nil
	}
	app.mu.Lock()
	authority := bytes.Clone(app.config.CanaryAuthorityPublicKey)
	genesisHex := app.genesisAppStateHex
	effects := cloneCanaryEffects(app.committed.CanaryEffects)
	oneShot := app.committed.CanaryOneShotConsumed
	app.mu.Unlock()

	code, _ := app.validateCanaryTx(request.Txs[0], authority, genesisHex, effects, oneShot)
	if code != 0 {
		return &abci.ProcessProposalResponse{Status: abci.PROCESS_PROPOSAL_STATUS_REJECT}, nil
	}
	return &abci.ProcessProposalResponse{Status: abci.PROCESS_PROPOSAL_STATUS_ACCEPT}, nil
}

// FinalizeBlock stages one empty block or one canary-bearing block.
func (app *Application) FinalizeBlock(_ context.Context, request *abci.FinalizeBlockRequest) (*abci.FinalizeBlockResponse, error) {
	if request == nil {
		return nil, fmt.Errorf("%w: FinalizeBlock request is nil", ErrInvalidRequest)
	}

	app.mu.Lock()
	defer app.mu.Unlock()

	if len(request.Hash) != sha256.Size {
		return nil, fmt.Errorf("%w: FinalizeBlock hash must be %d bytes", ErrInvalidRequest, sha256.Size)
	}

	expectedHeight := app.config.InitialHeight
	if app.committed.Height != 0 {
		expectedHeight = app.committed.Height + 1
	}
	if request.Height != expectedHeight {
		return nil, fmt.Errorf("%w: expected height %d, received %d", ErrInvalidRequest, expectedHeight, request.Height)
	}
	if app.pending != nil {
		return nil, ErrPendingCommit
	}

	nextEffects := cloneCanaryEffects(app.committed.CanaryEffects)
	oneShotConsumed := app.committed.CanaryOneShotConsumed
	var txResults []*abci.ExecTxResult
	var events []abci.Event

	if len(request.Txs) == 0 {
		// empty block path preserves oneShotConsumed
	} else if len(request.Txs) == 1 {
		code, log, applyResult, err := app.executeCanaryLocked(request.Txs[0], request.Height, nextEffects)
		if err != nil {
			// Non-canary or hard protocol failure: fail closed like historical D1A.
			results := []*abci.ExecTxResult{{
				Code:      CodeTransactionsDisabled,
				Log:       txDisabledLog,
				Codespace: "aen_d1a",
			}}
			return &abci.FinalizeBlockResponse{
				TxResults: results,
				AppHash:   bytes.Clone(app.committed.AppHash),
			}, fmt.Errorf("%w: FinalizeBlock received non-admitted transaction", ErrTransactionsDisabled)
		}
		if applyResult != nil && applyResult.result.Conflict {
			// Conflict is a deterministic rejected result but still may not advance state.
			// Fail closed: do not commit a conflict-bearing block.
			results := []*abci.ExecTxResult{{
				Code:      code,
				Log:       log,
				Codespace: "aen_d1a",
			}}
			return &abci.FinalizeBlockResponse{
				TxResults: results,
				AppHash:   bytes.Clone(app.committed.AppHash),
			}, fmt.Errorf("%w: FinalizeBlock canary conflict", ErrCanaryConflict)
		}
		if applyResult != nil {
			nextEffects = applyResult.nextEffects
			if applyResult.result.Code == 0 && applyResult.result.Record != nil && !applyResult.result.DuplicateTrue {
				// First successful non-duplicate recording closes the one-shot authority.
				oneShotConsumed = true
			}
			txResults = []*abci.ExecTxResult{{
				Code:      code,
				Log:       log,
				Codespace: "aen_d1a",
				Events:    canaryABCIEvents(applyResult.result),
			}}
			events = canaryABCIEvents(applyResult.result)
		}
	} else {
		results := make([]*abci.ExecTxResult, len(request.Txs))
		for index := range results {
			results[index] = &abci.ExecTxResult{
				Code:      CodeTransactionsDisabled,
				Log:       txDisabledLog,
				Codespace: "aen_d1a",
			}
		}
		return &abci.FinalizeBlockResponse{
			TxResults: results,
			AppHash:   bytes.Clone(app.committed.AppHash),
		}, fmt.Errorf("%w: FinalizeBlock received %d transaction(s)", ErrTransactionsDisabled, len(request.Txs))
	}

	// Bind one-shot flag into the canary root domain so it is consensus-committed.
	canaryRoot := framedHash(
		CanaryEffectsDomain+"+oneshot",
		CanaryEffectsRoot(nextEffects),
		[]byte(fmt.Sprintf("%t", oneShotConsumed)),
	)
	nextHash := framedHash(
		stateDomain,
		[]byte(app.config.ChainID),
		int64Bytes(app.config.InitialHeight),
		int64Bytes(request.Height),
		app.committed.AppHash,
		request.Hash,
		canaryRoot,
	)
	app.pending = &DurableState{
		Height:                request.Height,
		AppHash:               nextHash,
		BlockHash:             bytes.Clone(request.Hash),
		CanaryEffects:         nextEffects,
		CanaryOneShotConsumed: oneShotConsumed,
	}
	response := &abci.FinalizeBlockResponse{
		AppHash:   bytes.Clone(nextHash),
		TxResults: txResults,
		Events:    events,
	}
	return response, nil
}

type canaryExec struct {
	result      CanaryApplyResult
	nextEffects map[string]CanaryEffectRecord
}

func (app *Application) executeCanaryLocked(tx []byte, height int64, effects map[string]CanaryEffectRecord) (uint32, string, *canaryExec, error) {
	authority := app.config.CanaryAuthorityPublicKey
	code, log := app.validateCanaryTx(tx, authority, app.genesisAppStateHex, effects, app.committed.CanaryOneShotConsumed)
	if code == CodeTransactionsDisabled || code == CodeCanaryMalformed || code == CodeCanaryTooLarge || code == CodeCanaryUnauthorized {
		if code == CodeTransactionsDisabled {
			return code, log, nil, ErrTransactionsDisabled
		}
		// Malformed at Finalize after ProcessProposal accepted is a protocol fault.
		return code, log, nil, fmt.Errorf("%w: %s", ErrCanaryMalformed, log)
	}
	msg, err := ParseCanaryTx(tx)
	if err != nil {
		return CodeCanaryMalformed, err.Error(), nil, err
	}
	next, apply := ApplyCanaryEffect(effects, msg, height)
	return apply.Code, apply.Log, &canaryExec{result: apply, nextEffects: next}, nil
}

// validateCanaryTx returns ABCI code/log for the canary admission path.
func (app *Application) validateCanaryTx(
	tx []byte,
	authority []byte,
	genesisHex string,
	effects map[string]CanaryEffectRecord,
	oneShotConsumed bool,
) (uint32, string) {
	if len(tx) == 0 {
		return CodeTransactionsDisabled, txDisabledLog
	}
	if len(tx) > CanaryMaxTxBytes {
		return CodeCanaryTooLarge, "canary transaction exceeds max size"
	}
	// Fast reject non-JSON / non-canary.
	if !bytes.Contains(tx, []byte(CanaryTypeURL)) {
		return CodeTransactionsDisabled, txDisabledLog
	}
	msg, err := ParseCanaryTx(tx)
	if err != nil {
		if errors.Is(err, ErrCanaryMalformed) {
			return CodeCanaryMalformed, err.Error()
		}
		return CodeCanaryMalformed, err.Error()
	}
	if msg.GenesisAppStateSHA256 != genesisHex {
		return CodeCanaryMalformed, "canary genesis binding mismatch"
	}
	if len(authority) != ed25519.PublicKeySize {
		return CodeCanaryUnauthorized, "canary authority is not configured"
	}
	// Production one-shot: only the exact admitted effect ID + payload digest.
	if scoped := app.config.CanaryAuthority; scoped != nil {
		if !scoped.MatchesEffectScoped(msg.EffectID, msg.PayloadDigestSHA256) {
			return CodeCanaryUnauthorized, "canary effect is outside one-shot effect-scoped authority"
		}
	}
	// After the first distinct production canary is committed, refuse new effect IDs.
	// Exact duplicates of already-recorded effects remain idempotent.
	if oneShotConsumed {
		if existing, ok := effects[msg.EffectID]; !ok {
			return CodeCanaryUnauthorized, "canary one-shot authority already consumed"
		} else if existing.PayloadDigestSHA256 != msg.PayloadDigestSHA256 {
			return CodeCanaryConflict, "canary effect id already bound to a different payload digest"
		}
	}
	if err := VerifyCanarySignature(msg, authority); err != nil {
		return CodeCanaryUnauthorized, err.Error()
	}
	if existing, ok := effects[msg.EffectID]; ok && existing.PayloadDigestSHA256 != msg.PayloadDigestSHA256 {
		return CodeCanaryConflict, "canary effect id already bound to a different payload digest"
	}
	return 0, "canary ok"
}

func canaryABCIEvents(result CanaryApplyResult) []abci.Event {
	if result.Record == nil {
		return nil
	}
	attrs := make([]abci.EventAttribute, 0, len(result.EventAttributes))
	for _, item := range result.EventAttributes {
		attrs = append(attrs, abci.EventAttribute{Key: item.Key, Value: item.Value, Index: false})
	}
	return []abci.Event{{Type: CanaryEventType, Attributes: attrs}}
}

// ExtendVote emits no extension. Non-canary transaction-bearing requests fail closed.
func (app *Application) ExtendVote(_ context.Context, request *abci.ExtendVoteRequest) (*abci.ExtendVoteResponse, error) {
	if request == nil {
		return nil, fmt.Errorf("%w: ExtendVote request is nil", ErrInvalidRequest)
	}
	if len(request.Txs) == 0 {
		return &abci.ExtendVoteResponse{VoteExtension: nil}, nil
	}
	if len(request.Txs) != 1 {
		return nil, fmt.Errorf("%w: ExtendVote received non-canary transaction bytes", ErrTransactionsDisabled)
	}
	app.mu.Lock()
	authority := bytes.Clone(app.config.CanaryAuthorityPublicKey)
	genesisHex := app.genesisAppStateHex
	effects := cloneCanaryEffects(app.committed.CanaryEffects)
	oneShot := app.committed.CanaryOneShotConsumed
	app.mu.Unlock()
	code, _ := app.validateCanaryTx(request.Txs[0], authority, genesisHex, effects, oneShot)
	if code != 0 {
		return nil, fmt.Errorf("%w: ExtendVote received non-canary transaction bytes", ErrTransactionsDisabled)
	}
	return &abci.ExtendVoteResponse{VoteExtension: nil}, nil
}

// VerifyVoteExtension accepts only the empty extension produced above.
func (*Application) VerifyVoteExtension(_ context.Context, request *abci.VerifyVoteExtensionRequest) (*abci.VerifyVoteExtensionResponse, error) {
	if request == nil || len(request.VoteExtension) != 0 {
		return &abci.VerifyVoteExtensionResponse{Status: abci.VERIFY_VOTE_EXTENSION_STATUS_REJECT}, nil
	}
	return &abci.VerifyVoteExtensionResponse{Status: abci.VERIFY_VOTE_EXTENSION_STATUS_ACCEPT}, nil
}

// Commit is the only method that changes durable height/hash/canary state.
func (app *Application) Commit(context.Context, *abci.CommitRequest) (*abci.CommitResponse, error) {
	app.mu.Lock()
	defer app.mu.Unlock()
	if app.pending == nil {
		return nil, ErrNoPendingBlock
	}
	if err := saveState(app.stateRoot, app.stateFileName, app.config.ChainID, app.config.InitialHeight, app.genesisHash, *app.pending); err != nil {
		return nil, err
	}
	app.committed = DurableState{
		Height:                app.pending.Height,
		AppHash:               bytes.Clone(app.pending.AppHash),
		BlockHash:             bytes.Clone(app.pending.BlockHash),
		CanaryEffects:         cloneCanaryEffects(app.pending.CanaryEffects),
		CanaryOneShotConsumed: app.pending.CanaryOneShotConsumed,
	}
	app.pending = nil
	return &abci.CommitResponse{RetainHeight: 0}, nil
}

// ListSnapshots returns none because D1A does not provide state sync.
func (*Application) ListSnapshots(context.Context, *abci.ListSnapshotsRequest) (*abci.ListSnapshotsResponse, error) {
	return &abci.ListSnapshotsResponse{Snapshots: nil}, nil
}

// OfferSnapshot rejects every external snapshot.
func (*Application) OfferSnapshot(context.Context, *abci.OfferSnapshotRequest) (*abci.OfferSnapshotResponse, error) {
	return &abci.OfferSnapshotResponse{Result: abci.OFFER_SNAPSHOT_RESULT_REJECT}, nil
}

// LoadSnapshotChunk returns no bytes because no snapshots are advertised.
func (*Application) LoadSnapshotChunk(context.Context, *abci.LoadSnapshotChunkRequest) (*abci.LoadSnapshotChunkResponse, error) {
	return &abci.LoadSnapshotChunkResponse{Chunk: nil}, nil
}

// ApplySnapshotChunk aborts every attempted state-sync mutation.
func (*Application) ApplySnapshotChunk(context.Context, *abci.ApplySnapshotChunkRequest) (*abci.ApplySnapshotChunkResponse, error) {
	return &abci.ApplySnapshotChunkResponse{Result: abci.APPLY_SNAPSHOT_CHUNK_RESULT_ABORT}, nil
}

func framedHash(domain string, fields ...[]byte) []byte {
	hash := sha256.New()
	writeFrame(hash, []byte(domain))
	for _, field := range fields {
		writeFrame(hash, field)
	}
	return hash.Sum(nil)
}

type byteWriter interface {
	Write([]byte) (int, error)
}

func writeFrame(writer byteWriter, value []byte) {
	var length [8]byte
	binary.BigEndian.PutUint64(length[:], uint64(len(value)))
	_, _ = writer.Write(length[:])
	_, _ = writer.Write(value)
}

func int64Bytes(value int64) []byte {
	var encoded [8]byte
	binary.BigEndian.PutUint64(encoded[:], uint64(value))
	return encoded[:]
}

// MustCanaryAuthority is a test/helper for hex-encoding the authority public key.
func MustCanaryAuthorityHex(pub ed25519.PublicKey) string {
	return hex.EncodeToString(pub)
}
