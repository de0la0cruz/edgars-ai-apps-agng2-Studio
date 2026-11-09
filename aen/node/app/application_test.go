package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	abci "github.com/cometbft/cometbft/abci/types"
)

const testChainID = CanonicalChainID

var testConsensusPublicKey = bytes.Repeat([]byte{0x42}, 32)

var testGenesis = func() []byte {
	genesis, err := CanonicalGenesisAppState(testConsensusPublicKey)
	if err != nil {
		panic(err)
	}
	return genesis
}()

func TestApplicationImplementsAndExercisesAllFourteenABCIMethods(t *testing.T) {
	t.Parallel()
	application := newTestApplication(t)
	ctx := context.Background()

	info, err := application.Info(ctx, &abci.InfoRequest{})
	requireNoError(t, err)
	if info.LastBlockHeight != 0 || !bytes.Equal(info.LastBlockAppHash, GenesisHash(testChainID, 1, testGenesis)) {
		t.Fatalf("Info did not return deterministic height-zero state: %#v", info)
	}

	query, err := application.Query(ctx, &abci.QueryRequest{Path: "/forbidden"})
	requireNoError(t, err)
	if query.Code != CodeQueriesDisabled {
		t.Fatalf("Query code = %d, want %d", query.Code, CodeQueriesDisabled)
	}

	check, err := application.CheckTx(ctx, &abci.CheckTxRequest{Tx: []byte("forbidden")})
	requireNoError(t, err)
	if check.Code != CodeTransactionsDisabled {
		t.Fatalf("CheckTx code = %d, want %d", check.Code, CodeTransactionsDisabled)
	}

	initialized, err := application.InitChain(ctx, &abci.InitChainRequest{
		ChainId:       testChainID,
		InitialHeight: 1,
		AppStateBytes: bytes.Clone(testGenesis),
		Validators:    []abci.ValidatorUpdate{testValidatorUpdate(testConsensusPublicKey, 1)},
	})
	requireNoError(t, err)
	if !bytes.Equal(initialized.AppHash, GenesisHash(testChainID, 1, testGenesis)) {
		t.Fatal("InitChain returned a non-deterministic genesis hash")
	}

	prepared, err := application.PrepareProposal(ctx, &abci.PrepareProposalRequest{Txs: [][]byte{[]byte("forbidden")}})
	requireNoError(t, err)
	if len(prepared.Txs) != 0 {
		t.Fatal("PrepareProposal retained a transaction")
	}

	rejected, err := application.ProcessProposal(ctx, &abci.ProcessProposalRequest{Txs: [][]byte{[]byte("forbidden")}})
	requireNoError(t, err)
	if rejected.Status != abci.PROCESS_PROPOSAL_STATUS_REJECT {
		t.Fatalf("transaction proposal status = %v, want REJECT", rejected.Status)
	}
	accepted, err := application.ProcessProposal(ctx, &abci.ProcessProposalRequest{})
	requireNoError(t, err)
	if accepted.Status != abci.PROCESS_PROPOSAL_STATUS_ACCEPT {
		t.Fatalf("empty proposal status = %v, want ACCEPT", accepted.Status)
	}

	blockHash := sha256.Sum256([]byte("block-1"))
	finalized, err := application.FinalizeBlock(ctx, &abci.FinalizeBlockRequest{
		Height: 1,
		Hash:   blockHash[:],
	})
	requireNoError(t, err)
	if len(finalized.AppHash) != sha256.Size {
		t.Fatalf("FinalizeBlock application hash length = %d", len(finalized.AppHash))
	}

	extended, err := application.ExtendVote(ctx, &abci.ExtendVoteRequest{})
	requireNoError(t, err)
	if len(extended.VoteExtension) != 0 {
		t.Fatal("ExtendVote emitted an extension")
	}
	verified, err := application.VerifyVoteExtension(ctx, &abci.VerifyVoteExtensionRequest{})
	requireNoError(t, err)
	if verified.Status != abci.VERIFY_VOTE_EXTENSION_STATUS_ACCEPT {
		t.Fatalf("empty vote extension status = %v, want ACCEPT", verified.Status)
	}

	snapshots, err := application.ListSnapshots(ctx, &abci.ListSnapshotsRequest{})
	requireNoError(t, err)
	if len(snapshots.Snapshots) != 0 {
		t.Fatal("ListSnapshots advertised a snapshot")
	}
	offered, err := application.OfferSnapshot(ctx, &abci.OfferSnapshotRequest{})
	requireNoError(t, err)
	if offered.Result != abci.OFFER_SNAPSHOT_RESULT_REJECT {
		t.Fatalf("OfferSnapshot result = %v, want REJECT", offered.Result)
	}
	chunk, err := application.LoadSnapshotChunk(ctx, &abci.LoadSnapshotChunkRequest{})
	requireNoError(t, err)
	if len(chunk.Chunk) != 0 {
		t.Fatal("LoadSnapshotChunk returned data")
	}
	applied, err := application.ApplySnapshotChunk(ctx, &abci.ApplySnapshotChunkRequest{Chunk: []byte("forbidden")})
	requireNoError(t, err)
	if applied.Result != abci.APPLY_SNAPSHOT_CHUNK_RESULT_ABORT {
		t.Fatalf("ApplySnapshotChunk result = %v, want ABORT", applied.Result)
	}

	committed, err := application.Commit(ctx, &abci.CommitRequest{})
	requireNoError(t, err)
	if committed.RetainHeight != 0 {
		t.Fatalf("Commit retain height = %d, want 0", committed.RetainHeight)
	}
}

func TestEveryTransactionBoundaryFailsClosed(t *testing.T) {
	t.Parallel()
	application := newTestApplication(t)
	ctx := context.Background()
	tx := []byte("this-is-always-untrusted")

	check, err := application.CheckTx(ctx, &abci.CheckTxRequest{Tx: tx})
	requireNoError(t, err)
	if check.Code == abci.CodeTypeOK {
		t.Fatal("CheckTx accepted a transaction")
	}
	prepared, err := application.PrepareProposal(ctx, &abci.PrepareProposalRequest{Txs: [][]byte{tx}})
	requireNoError(t, err)
	if len(prepared.Txs) != 0 {
		t.Fatal("PrepareProposal retained a transaction")
	}
	processed, err := application.ProcessProposal(ctx, &abci.ProcessProposalRequest{Txs: [][]byte{tx}})
	requireNoError(t, err)
	if processed.Status != abci.PROCESS_PROPOSAL_STATUS_REJECT {
		t.Fatal("ProcessProposal accepted a transaction-bearing block")
	}

	blockHash := sha256.Sum256([]byte("transaction-bearing-block"))
	response, err := application.FinalizeBlock(ctx, &abci.FinalizeBlockRequest{
		Txs:    [][]byte{tx},
		Hash:   blockHash[:],
		Height: 1,
	})
	if !errors.Is(err, ErrTransactionsDisabled) {
		t.Fatalf("FinalizeBlock error = %v, want ErrTransactionsDisabled", err)
	}
	if len(response.TxResults) != 1 || response.TxResults[0].Code == abci.CodeTypeOK {
		t.Fatalf("FinalizeBlock did not return a deterministic rejected result: %#v", response)
	}
	if _, err := application.Commit(ctx, &abci.CommitRequest{}); !errors.Is(err, ErrNoPendingBlock) {
		t.Fatalf("Commit after rejected block error = %v, want ErrNoPendingBlock", err)
	}
	if _, err := application.ExtendVote(ctx, &abci.ExtendVoteRequest{Txs: [][]byte{tx}}); !errors.Is(err, ErrTransactionsDisabled) {
		t.Fatalf("ExtendVote error = %v, want ErrTransactionsDisabled", err)
	}
	verified, err := application.VerifyVoteExtension(ctx, &abci.VerifyVoteExtensionRequest{VoteExtension: tx})
	requireNoError(t, err)
	if verified.Status != abci.VERIFY_VOTE_EXTENSION_STATUS_REJECT {
		t.Fatal("VerifyVoteExtension accepted a non-empty extension")
	}
}

func TestStatePersistsOnlyAtCommitAndSurvivesRestart(t *testing.T) {
	t.Parallel()
	directory := privateTempDir(t)
	statePath := filepath.Join(directory, "app-state.json")
	config := testConfig(t, statePath)
	application, err := NewApplication(config)
	requireNoError(t, err)
	blockHash := sha256.Sum256([]byte("restart-block"))
	response, err := application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{Height: 1, Hash: blockHash[:]})
	requireNoError(t, err)

	if _, err := os.Stat(statePath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("state exists before Commit: %v", err)
	}
	uncommittedRestart, err := NewApplication(config)
	requireNoError(t, err)
	if uncommittedRestart.State().Height != 0 {
		t.Fatal("FinalizeBlock changed durable height before Commit")
	}

	_, err = application.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)
	restarted, err := NewApplication(config)
	requireNoError(t, err)
	restartedState := restarted.State()
	if restartedState.Height != 1 || !bytes.Equal(restartedState.AppHash, response.AppHash) || !bytes.Equal(restartedState.BlockHash, blockHash[:]) {
		t.Fatalf("restart state mismatch: %#v", restartedState)
	}
	info, err := restarted.Info(context.Background(), &abci.InfoRequest{})
	requireNoError(t, err)
	if info.LastBlockHeight != 1 || !bytes.Equal(info.LastBlockAppHash, response.AppHash) {
		t.Fatalf("restart Info mismatch: %#v", info)
	}
	fileInfo, err := os.Stat(statePath)
	requireNoError(t, err)
	if fileInfo.Mode().Perm() != 0o600 {
		t.Fatalf("state mode = %o, want 600", fileInfo.Mode().Perm())
	}
}

func TestDurableStateCannotCrossGenesisIdentity(t *testing.T) {
	t.Parallel()
	directory := privateTempDir(t)
	statePath := filepath.Join(directory, "app-state.json")
	config := testConfig(t, statePath)
	application, err := NewApplication(config)
	requireNoError(t, err)
	blockHash := sha256.Sum256([]byte("genesis-bound-block"))
	_, err = application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{Height: 1, Hash: blockHash[:]})
	requireNoError(t, err)
	_, err = application.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)

	otherGenesis, err := CanonicalGenesisAppState(bytes.Repeat([]byte{0x24}, 32))
	requireNoError(t, err)
	config.GenesisAppState = otherGenesis
	if _, err := NewApplication(config); !errors.Is(err, ErrMalformedState) {
		t.Fatalf("cross-genesis restart error = %v, want ErrMalformedState", err)
	}
}

func TestDeterministicGenesisAndApplicationHashes(t *testing.T) {
	t.Parallel()
	firstGenesis := GenesisHash(testChainID, 1, testGenesis)
	secondGenesis := GenesisHash(testChainID, 1, bytes.Clone(testGenesis))
	if !bytes.Equal(firstGenesis, secondGenesis) {
		t.Fatal("identical genesis inputs produced different hashes")
	}
	if bytes.Equal(firstGenesis, GenesisHash(testChainID+"-other", 1, testGenesis)) ||
		bytes.Equal(firstGenesis, GenesisHash(testChainID, 2, testGenesis)) ||
		bytes.Equal(firstGenesis, GenesisHash(testChainID, 1, append(bytes.Clone(testGenesis), '!'))) {
		t.Fatal("genesis hash did not bind every identity field")
	}

	first := newTestApplication(t)
	second := newTestApplication(t)
	blockHash := sha256.Sum256([]byte("same-block"))
	firstResponse, err := first.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{Height: 1, Hash: blockHash[:]})
	requireNoError(t, err)
	secondResponse, err := second.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{Height: 1, Hash: blockHash[:]})
	requireNoError(t, err)
	if !bytes.Equal(firstResponse.AppHash, secondResponse.AppHash) {
		t.Fatal("identical blocks produced different application hashes")
	}
}

func TestMalformedStateFailsClosed(t *testing.T) {
	t.Parallel()
	tests := map[string][]byte{
		"not-json":        []byte("not-json\n"),
		"unknown-field":   []byte(`{"format":"agng-aen-d1a-state-v1","unknown":true}`),
		"empty-object":    []byte("{}\n"),
		"trailing-object": []byte("{}\n{}\n"),
	}
	for name, content := range tests {
		content := content
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			statePath := filepath.Join(privateTempDir(t), "app-state.json")
			requireNoError(t, os.WriteFile(statePath, content, 0o600))
			if _, err := NewApplication(testConfig(t, statePath)); !errors.Is(err, ErrMalformedState) {
				t.Fatalf("NewApplication error = %v, want ErrMalformedState", err)
			}
		})
	}
}

func TestStateRecordRejectsDuplicateAndNoncanonicalEncoding(t *testing.T) {
	t.Parallel()
	directory := privateTempDir(t)
	statePath := filepath.Join(directory, "app-state.json")
	config := testConfig(t, statePath)
	application, err := NewApplication(config)
	requireNoError(t, err)
	blockHash := sha256.Sum256([]byte("canonical-state-record"))
	_, err = application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{Height: 1, Hash: blockHash[:]})
	requireNoError(t, err)
	_, err = application.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)
	canonical, err := os.ReadFile(statePath)
	requireNoError(t, err)

	var indented bytes.Buffer
	requireNoError(t, json.Indent(&indented, bytes.TrimSpace(canonical), "", "  "))
	indented.WriteByte('\n')
	cases := map[string][]byte{
		"duplicate field": bytes.Replace(canonical, []byte("{"), []byte(`{"format":"shadow",`), 1),
		"indented record": indented.Bytes(),
		"missing newline": bytes.TrimSuffix(canonical, []byte("\n")),
	}
	for name, content := range cases {
		t.Run(name, func(t *testing.T) {
			requireNoError(t, os.WriteFile(statePath, content, 0o600))
			if _, err := NewApplication(config); !errors.Is(err, ErrMalformedState) {
				t.Fatalf("NewApplication error = %v, want ErrMalformedState", err)
			}
		})
	}
}

func TestGenesisAppStateIsClosedAndEconomicallyInactive(t *testing.T) {
	t.Parallel()
	tests := map[string]func(map[string]any){
		"extra top-level field": func(state map[string]any) { state["extra"] = true },
		"wrong canonical asset": func(state map[string]any) { state["nativeAssetCanonicalId"] = "aen:wrong" },
		"bank balance":          func(state map[string]any) { commitmentMap(state)["bankBalanceCreated"] = true },
		"staking validator":     func(state map[string]any) { commitmentMap(state)["stakingValidatorCreated"] = true },
		"delegation":            func(state map[string]any) { commitmentMap(state)["delegationCreated"] = true },
		"token weighted":        func(state map[string]any) { commitmentMap(state)["tokenWeightedPower"] = true },
		"spendable":             func(state map[string]any) { commitmentMap(state)["spendable"] = true },
		"missing boolean":       func(state map[string]any) { delete(commitmentMap(state), "spendable") },
	}
	for name, mutate := range tests {
		mutate := mutate
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var decoded map[string]any
			requireNoError(t, json.Unmarshal(testGenesis, &decoded))
			mutate(decoded)
			mutated, err := json.Marshal(decoded)
			requireNoError(t, err)
			config := testConfig(t, filepath.Join(privateTempDir(t), "app-state.json"))
			config.GenesisAppState = mutated
			if _, err := NewApplication(config); !errors.Is(err, ErrInvalidRequest) {
				t.Fatalf("NewApplication error = %v, want ErrInvalidRequest", err)
			}
		})
	}
}

func TestGenesisAppStateFormattingNormalizesButDuplicateKeysFail(t *testing.T) {
	t.Parallel()
	var value any
	requireNoError(t, json.Unmarshal(testGenesis, &value))
	indented, err := json.MarshalIndent(value, "", "  ")
	requireNoError(t, err)
	state, canonical, err := ParseGenesisAppState(indented)
	requireNoError(t, err)
	if state.ChainID != CanonicalChainID || !bytes.Equal(canonical, testGenesis) {
		t.Fatal("formatted application state did not normalize to the canonical identity")
	}

	duplicate := bytes.Replace(testGenesis, []byte(`"schemaVersion":`), []byte(`"schemaVersion":"agng-aen-d1a-genesis-app-state-v1","schemaVersion":`), 1)
	if _, _, err := ParseGenesisAppState(duplicate); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("duplicate-key error = %v, want ErrInvalidRequest", err)
	}
}

func TestInitChainBindsExactlyOnePowerOneEd25519Validator(t *testing.T) {
	t.Parallel()
	otherKey := bytes.Repeat([]byte{0x24}, 32)
	tests := map[string][]abci.ValidatorUpdate{
		"missing": nil,
		"multiple": {
			testValidatorUpdate(testConsensusPublicKey, 1),
			testValidatorUpdate(otherKey, 1),
		},
		"wrong power":       {testValidatorUpdate(testConsensusPublicKey, 2)},
		"wrong fingerprint": {testValidatorUpdate(otherKey, 1)},
		"wrong key type": {{
			Power:       1,
			PubKeyType:  "secp256k1",
			PubKeyBytes: bytes.Repeat([]byte{0x03}, 33),
		}},
	}
	for name, validators := range tests {
		validators := validators
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			application := newTestApplication(t)
			_, err := application.InitChain(context.Background(), &abci.InitChainRequest{
				ChainId:       testChainID,
				InitialHeight: 1,
				AppStateBytes: bytes.Clone(testGenesis),
				Validators:    validators,
			})
			if !errors.Is(err, ErrInvalidRequest) {
				t.Fatalf("InitChain error = %v, want ErrInvalidRequest", err)
			}
		})
	}
}

func TestConsensusFingerprintIsDomainSeparatedAndDeterministic(t *testing.T) {
	t.Parallel()
	vectorKey := make([]byte, 32)
	for index := range vectorKey {
		vectorKey[index] = byte(index)
	}
	vector, err := ConsensusPublicKeyFingerprint(vectorKey)
	requireNoError(t, err)
	if vector != "350e9e2a65ad19000f7968502df2e108ec2b12c76c96ec725d70d1b05d3daffe" {
		t.Fatalf("cross-language fingerprint = %q", vector)
	}
	first, err := ConsensusPublicKeyFingerprint(testConsensusPublicKey)
	requireNoError(t, err)
	second, err := ConsensusPublicKeyFingerprint(bytes.Clone(testConsensusPublicKey))
	requireNoError(t, err)
	other, err := ConsensusPublicKeyFingerprint(bytes.Repeat([]byte{0x24}, 32))
	requireNoError(t, err)
	if first != second || first == other || len(first) != sha256.Size*2 {
		t.Fatalf("unexpected fingerprints: first=%q second=%q other=%q", first, second, other)
	}
	if _, err := ConsensusPublicKeyFingerprint([]byte("short")); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("short key error = %v, want ErrInvalidRequest", err)
	}
}

func TestSymlinkAndHardLinkStateFailClosed(t *testing.T) {
	t.Parallel()
	directory := privateTempDir(t)
	target := filepath.Join(directory, "target.json")
	requireNoError(t, os.WriteFile(target, []byte("{}\n"), 0o600))

	symlink := filepath.Join(directory, "symlink.json")
	requireNoError(t, os.Symlink(target, symlink))
	if _, err := NewApplication(testConfig(t, symlink)); !errors.Is(err, ErrMalformedState) {
		t.Fatalf("symlink state error = %v, want ErrMalformedState", err)
	}

	hardlink := filepath.Join(directory, "hardlink.json")
	requireNoError(t, os.Link(target, hardlink))
	if _, err := NewApplication(testConfig(t, hardlink)); !errors.Is(err, ErrMalformedState) {
		t.Fatalf("hard-linked state error = %v, want ErrMalformedState", err)
	}
}

func newTestApplication(t *testing.T) *Application {
	t.Helper()
	application, err := NewApplication(testConfig(t, filepath.Join(privateTempDir(t), "app-state.json")))
	requireNoError(t, err)
	return application
}

func testValidatorUpdate(publicKey []byte, power int64) abci.ValidatorUpdate {
	return abci.ValidatorUpdate{
		Power:       power,
		PubKeyType:  "ed25519",
		PubKeyBytes: bytes.Clone(publicKey),
	}
}

func testConfig(t *testing.T, statePath string) Config {
	t.Helper()
	root, err := os.OpenRoot(filepath.Dir(statePath))
	requireNoError(t, err)
	t.Cleanup(func() { requireNoError(t, root.Close()) })
	return Config{
		ChainID:         testChainID,
		InitialHeight:   1,
		GenesisAppState: bytes.Clone(testGenesis),
		StateRoot:       root,
		StateName:       filepath.Base(statePath),
	}
}

func commitmentMap(state map[string]any) map[string]any {
	commitment, ok := state["selfBondIdentityCommitment"].(map[string]any)
	if !ok {
		panic("test genesis commitment is not an object")
	}
	return commitment
}

func requireNoError(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func privateTempDir(t *testing.T) string {
	t.Helper()
	directory := t.TempDir()
	requireNoError(t, os.Chmod(directory, 0o700))
	return directory
}
