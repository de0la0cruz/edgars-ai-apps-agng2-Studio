package app

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	abci "github.com/cometbft/cometbft/abci/types"
)

func TestCanaryEncodingSigningAndDuplicateEffectInvariants(t *testing.T) {
	t.Parallel()
	pub, priv, err := ed25519.GenerateKey(nil)
	requireNoError(t, err)

	application := newCanaryTestApplication(t, pub)
	genesisHex := GenesisAppStateDigestHex(testGenesis)

	payloadDigest, err := CanonicalCanaryPayloadDigest(CanaryPayload{Kind: CanaryPayloadKind})
	requireNoError(t, err)

	unsigned := CanaryMessage{
		TypeURL:               CanaryTypeURL,
		SchemaVersion:         CanaryMsgSchemaVersion,
		ChainID:               CanonicalChainID,
		GenesisAppStateSHA256: genesisHex,
		EffectID:              "aen-canary-unit-001",
		PayloadDigestSHA256:   payloadDigest,
		Payload:               CanaryPayload{Kind: CanaryPayloadKind},
	}
	signed, err := SignCanaryMessage(unsigned, priv)
	requireNoError(t, err)
	tx, err := EncodeCanaryTx(signed)
	requireNoError(t, err)

	// Wrong chain / wrong genesis / oversized / wrong signer / malformed.
	t.Run("malformed_unknown_field", func(t *testing.T) {
		t.Parallel()
		bad := append([]byte(`{"extra":true,`), tx[1:]...)
		if _, err := ParseCanaryTx(bad); !errors.Is(err, ErrCanaryMalformed) {
			t.Fatalf("ParseCanaryTx error = %v, want ErrCanaryMalformed", err)
		}
	})
	t.Run("wrong_signer", func(t *testing.T) {
		t.Parallel()
		otherPub, otherPriv, err := ed25519.GenerateKey(nil)
		requireNoError(t, err)
		_ = otherPub
		wrong, err := SignCanaryMessage(unsigned, otherPriv)
		requireNoError(t, err)
		wrongTx, err := EncodeCanaryTx(wrong)
		requireNoError(t, err)
		check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: wrongTx})
		requireNoError(t, err)
		if check.Code != CodeCanaryUnauthorized {
			t.Fatalf("CheckTx code = %d, want %d", check.Code, CodeCanaryUnauthorized)
		}
	})
	t.Run("wrong_genesis_binding", func(t *testing.T) {
		t.Parallel()
		mut := unsigned
		mut.GenesisAppStateSHA256 = hex.EncodeToString(bytes.Repeat([]byte{0x11}, 32))
		// Fix payload digest stays same; resign.
		// unsigned fields must re-sign.
		// Use a clone with wrong genesis after signing original — re-sign with wrong genesis.
		signedWrong, err := SignCanaryMessage(mut, priv)
		requireNoError(t, err)
		wrongTx, err := EncodeCanaryTx(signedWrong)
		requireNoError(t, err)
		check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: wrongTx})
		requireNoError(t, err)
		if check.Code != CodeCanaryMalformed {
			t.Fatalf("CheckTx code = %d, want %d", check.Code, CodeCanaryMalformed)
		}
	})
	t.Run("oversize", func(t *testing.T) {
		t.Parallel()
		huge := bytes.Repeat([]byte("a"), CanaryMaxTxBytes+1)
		check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: huge})
		requireNoError(t, err)
		if check.Code != CodeCanaryTooLarge && check.Code != CodeTransactionsDisabled {
			t.Fatalf("CheckTx code = %d", check.Code)
		}
	})

	// Happy path: CheckTx → Prepare → Process → Finalize → Commit → Query → restart.
	check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: tx})
	requireNoError(t, err)
	if check.Code != 0 {
		t.Fatalf("CheckTx code = %d log=%s", check.Code, check.Log)
	}
	prepared, err := application.PrepareProposal(context.Background(), &abci.PrepareProposalRequest{
		Txs: [][]byte{[]byte("junk"), tx, []byte("more-junk")},
	})
	requireNoError(t, err)
	if len(prepared.Txs) != 1 || !bytes.Equal(prepared.Txs[0], tx) {
		t.Fatalf("PrepareProposal retained unexpected txs: %#v", prepared.Txs)
	}
	processed, err := application.ProcessProposal(context.Background(), &abci.ProcessProposalRequest{Txs: [][]byte{tx}})
	requireNoError(t, err)
	if processed.Status != abci.PROCESS_PROPOSAL_STATUS_ACCEPT {
		t.Fatal("ProcessProposal rejected valid canary")
	}
	blockHash := sha256.Sum256([]byte("canary-block-1"))
	finalized, err := application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{
		Height: 1,
		Hash:   blockHash[:],
		Txs:    [][]byte{tx},
	})
	requireNoError(t, err)
	if len(finalized.TxResults) != 1 || finalized.TxResults[0].Code != 0 {
		t.Fatalf("FinalizeBlock tx results = %#v", finalized.TxResults)
	}
	if len(finalized.Events) == 0 || finalized.Events[0].Type != CanaryEventType {
		t.Fatalf("missing canary event: %#v", finalized.Events)
	}
	_, err = application.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)

	query, err := application.Query(context.Background(), &abci.QueryRequest{
		Path: CanaryQueryPathPrefix + "aen-canary-unit-001",
	})
	requireNoError(t, err)
	if query.Code != 0 {
		t.Fatalf("Query code = %d log=%s", query.Code, query.Log)
	}
	var record CanaryEffectRecord
	requireNoError(t, json.Unmarshal(query.Value, &record))
	if record.EffectID != "aen-canary-unit-001" || record.PayloadDigestSHA256 != payloadDigest || record.Status != "RECORDED" {
		t.Fatalf("query record mismatch: %#v", record)
	}

	// Exact duplicate is idempotent success without double registry growth.
	dupFinal, err := application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{
		Height: 2,
		Hash:   sha256Sum("canary-block-2"),
		Txs:    [][]byte{tx},
	})
	requireNoError(t, err)
	if dupFinal.TxResults[0].Code != 0 {
		t.Fatalf("duplicate FinalizeBlock code = %d", dupFinal.TxResults[0].Code)
	}
	_, err = application.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)
	if got, ok := application.CanaryEffect("aen-canary-unit-001"); !ok || got.Height != 1 {
		t.Fatalf("duplicate must not rewrite first height: %#v ok=%v", got, ok)
	}

	// Conflict: same effect ID, different digest (force by mutating payload kind digest field illegitimately after sign).
	// Build a second payload digest is impossible for the only admitted kind; inject conflict via ApplyCanaryEffect unit path.
	effects := map[string]CanaryEffectRecord{
		"aen-canary-conflict": {
			EffectID:            "aen-canary-conflict",
			PayloadDigestSHA256: payloadDigest,
			Height:              1,
			Status:              "RECORDED",
		},
	}
	conflictMsg := signed
	conflictMsg.EffectID = "aen-canary-conflict"
	conflictMsg.PayloadDigestSHA256 = hex.EncodeToString(bytes.Repeat([]byte{0x22}, 32))
	// Skip full validate; unit-level ApplyCanaryEffect conflict:
	_, apply := ApplyCanaryEffect(effects, conflictMsg, 3)
	if !apply.Conflict || apply.Code != CodeCanaryConflict {
		t.Fatalf("ApplyCanaryEffect conflict = %#v", apply)
	}

	// Restart preserves canary registry (same descriptor-relative state file).
	restarted2, err := NewApplication(Config{
		ChainID:                  testChainID,
		InitialHeight:            1,
		GenesisAppState:          bytes.Clone(testGenesis),
		StateRoot:                application.stateRoot,
		StateName:                application.stateFileName,
		CanaryAuthorityPublicKey: pub,
	})
	requireNoError(t, err)
	if got, ok := restarted2.CanaryEffect("aen-canary-unit-001"); !ok || got.PayloadDigestSHA256 != payloadDigest {
		t.Fatalf("restart lost canary: %#v ok=%v", got, ok)
	}
}

func TestCanaryStateV1MigratesAndEmptyBlocksRemainGreen(t *testing.T) {
	t.Parallel()
	pub, _, err := ed25519.GenerateKey(nil)
	requireNoError(t, err)
	directory := privateTempDir(t)
	statePath := filepath.Join(directory, "app-state.json")

	// Write a valid v1 state by using a temporary app that we force-save via
	// the historical checksum path: produce v1 record manually matching prior format.
	genesisHash := GenesisHash(testChainID, 1, testGenesis)
	blockHash := sha256.Sum256([]byte("v1-block"))
	// First create height-1 state with a v1-only app hash path is complex; instead:
	// start canary app, commit empty block (writes v2), assert empty blocks work,
	// and separately unit-test load of synthetic v1.
	config := canaryTestConfig(t, statePath, pub)
	application, err := NewApplication(config)
	requireNoError(t, err)
	finalized, err := application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{
		Height: 1,
		Hash:   blockHash[:],
	})
	requireNoError(t, err)
	_, err = application.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)
	if len(finalized.AppHash) != sha256.Size {
		t.Fatal("empty block app hash missing")
	}

	// Synthetic v1 record load.
	v1Directory := privateTempDir(t)
	v1Path := filepath.Join(v1Directory, "app-state.json")
	v1Record := stateRecordV1{
		Format:        stateFileFormatV1,
		ChainID:       testChainID,
		InitialHeight: 1,
		Height:        1,
		GenesisHash:   hex.EncodeToString(genesisHash),
		AppHash:       hex.EncodeToString(finalized.AppHash),
		BlockHash:     hex.EncodeToString(blockHash[:]),
	}
	v1Record.Checksum = checksumRecordV1(v1Record)
	v1Bytes, err := json.Marshal(v1Record)
	requireNoError(t, err)
	v1Bytes = append(v1Bytes, '\n')
	requireNoError(t, writePrivateFile(t, v1Path, v1Bytes))

	migrated, err := NewApplication(canaryTestConfig(t, v1Path, pub))
	requireNoError(t, err)
	if migrated.State().Height != 1 {
		t.Fatalf("migrated height = %d", migrated.State().Height)
	}
	// Next commit rewrites as v2.
	_, err = migrated.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{
		Height: 2,
		Hash:   sha256Sum("post-migrate"),
	})
	requireNoError(t, err)
	_, err = migrated.Commit(context.Background(), &abci.CommitRequest{})
	requireNoError(t, err)
	raw, err := readPrivateFile(t, v1Path)
	requireNoError(t, err)
	if !bytes.Contains(raw, []byte(stateFileFormat)) {
		t.Fatalf("expected current state format after commit, got %s", raw)
	}
}

func TestNonCanaryTransactionsStillFailClosed(t *testing.T) {
	t.Parallel()
	pub, _, err := ed25519.GenerateKey(nil)
	requireNoError(t, err)
	application := newCanaryTestApplication(t, pub)
	tx := []byte("this-is-always-untrusted")
	check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: tx})
	requireNoError(t, err)
	if check.Code == 0 {
		t.Fatal("CheckTx accepted non-canary")
	}
	prepared, err := application.PrepareProposal(context.Background(), &abci.PrepareProposalRequest{Txs: [][]byte{tx}})
	requireNoError(t, err)
	if len(prepared.Txs) != 0 {
		t.Fatal("PrepareProposal retained non-canary")
	}
	processed, err := application.ProcessProposal(context.Background(), &abci.ProcessProposalRequest{Txs: [][]byte{tx}})
	requireNoError(t, err)
	if processed.Status != abci.PROCESS_PROPOSAL_STATUS_REJECT {
		t.Fatal("ProcessProposal accepted non-canary")
	}
}

func newCanaryTestApplication(t *testing.T, authority ed25519.PublicKey) *Application {
	t.Helper()
	statePath := filepath.Join(privateTempDir(t), "app-state.json")
	application, err := NewApplication(canaryTestConfig(t, statePath, authority))
	requireNoError(t, err)
	return application
}

func canaryTestConfig(t *testing.T, statePath string, authority ed25519.PublicKey) Config {
	t.Helper()
	root, err := os.OpenRoot(filepath.Dir(statePath))
	requireNoError(t, err)
	t.Cleanup(func() { requireNoError(t, root.Close()) })
	return Config{
		ChainID:                  testChainID,
		InitialHeight:            1,
		GenesisAppState:          bytes.Clone(testGenesis),
		StateRoot:                root,
		StateName:                filepath.Base(statePath),
		CanaryAuthorityPublicKey: bytes.Clone(authority),
	}
}

func sha256Sum(value string) []byte {
	sum := sha256.Sum256([]byte(value))
	return sum[:]
}

func writePrivateFile(t *testing.T, path string, data []byte) error {
	t.Helper()
	return os.WriteFile(path, data, 0o600)
}

func readPrivateFile(t *testing.T, path string) ([]byte, error) {
	t.Helper()
	return os.ReadFile(path)
}
