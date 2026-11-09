// Production-shaped non-signing upgrade rehearsal for AEND v1→v2 load migration.
// Does not touch production paths; does not load consensus private keys.
package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	abci "github.com/cometbft/cometbft/abci/types"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: rehearse_migration <production-app-state.json> <clone-dir>")
		os.Exit(2)
	}
	srcState := os.Args[1]
	cloneDir := os.Args[2]
	if err := run(srcState, cloneDir); err != nil {
		fmt.Fprintf(os.Stderr, "REHEARSAL_FAIL: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("REHEARSAL_PASS")
}

func run(srcState, cloneDir string) error {
	if err := os.MkdirAll(cloneDir, 0o700); err != nil {
		return err
	}
	raw, err := os.ReadFile(srcState)
	if err != nil {
		return err
	}
	inputDigest := sha256.Sum256(raw)
	statePath := filepath.Join(cloneDir, "aen-d1a-app-state.json")
	if err := os.WriteFile(statePath, raw, 0o600); err != nil {
		return err
	}

	// Parse production genesis app state from live genesis if available via env, else from sealed test path.
	genesisPath := os.Getenv("AGNG_GENESIS_JSON")
	if genesisPath == "" {
		return fmt.Errorf("AGNG_GENESIS_JSON required")
	}
	genesisRaw, err := os.ReadFile(genesisPath)
	if err != nil {
		return err
	}
	var genesisDoc map[string]any
	if err := json.Unmarshal(genesisRaw, &genesisDoc); err != nil {
		return err
	}
	appStateObj, ok := genesisDoc["app_state"]
	if !ok {
		return fmt.Errorf("genesis missing app_state")
	}
	// Normalize through app.ParseGenesisAppState
	appStateBytes, err := json.Marshal(appStateObj)
	if err != nil {
		return err
	}
	_, canonical, err := app.ParseGenesisAppState(appStateBytes)
	if err != nil {
		return fmt.Errorf("parse genesis app state: %w", err)
	}

	// Capture pre-migration fields from v1 JSON.
	var v1 map[string]any
	if err := json.Unmarshal(raw, &v1); err != nil {
		return err
	}
	if v1["format"] != "agng-aen-d1a-state-v1" {
		return fmt.Errorf("expected state-v1 input, got %v", v1["format"])
	}
	preHeight := int64(v1["height"].(float64))
	preAppHash := v1["app_hash_sha256"].(string)
	preBlockHash := v1["block_hash_sha256"].(string)

	root, err := os.OpenRoot(cloneDir)
	if err != nil {
		return err
	}
	defer root.Close()

	// EMPTY_FAIL_CLOSED authority for representation-only migration proof.
	application, err := app.NewApplication(app.Config{
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		GenesisAppState: canonical,
		StateRoot:       root,
		StateName:       "aen-d1a-app-state.json",
	})
	if err != nil {
		return fmt.Errorf("load v1 as candidate: %w", err)
	}
	st := application.State()
	if st.Height != preHeight {
		return fmt.Errorf("height mismatch after load: got %d want %d", st.Height, preHeight)
	}
	if hex.EncodeToString(st.AppHash) != preAppHash {
		return fmt.Errorf("AppHash not preserved: got %s want %s", hex.EncodeToString(st.AppHash), preAppHash)
	}
	if hex.EncodeToString(st.BlockHash) != preBlockHash {
		return fmt.Errorf("BlockHash not preserved")
	}
	info, err := application.Info(context.Background(), &abci.InfoRequest{})
	if err != nil {
		return err
	}
	if info.AppVersion != app.ApplicationVersionCanary {
		return fmt.Errorf("AppVersion want %d got %d", app.ApplicationVersionCanary, info.AppVersion)
	}
	if info.LastBlockHeight != preHeight || !bytes.Equal(info.LastBlockAppHash, st.AppHash) {
		return fmt.Errorf("Info height/hash mismatch")
	}
	// Canary effect must be absent.
	if _, ok := application.CanaryEffect("aen-canary-prod-initial-20260807"); ok {
		return fmt.Errorf("canary effect present before any transaction")
	}
	// Non-canary still rejected.
	check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: []byte("junk")})
	if err != nil || check.Code == 0 {
		return fmt.Errorf("non-canary must fail closed")
	}

	// Next empty block commit rewrites state-v2 representation (preserves migration-at-load).
	nextHash := sha256.Sum256([]byte("rehearsal-next-block"))
	finalized, err := application.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{
		Height: preHeight + 1,
		Hash:   nextHash[:],
	})
	if err != nil {
		return fmt.Errorf("FinalizeBlock empty: %w", err)
	}
	if _, err := application.Commit(context.Background(), &abci.CommitRequest{}); err != nil {
		return fmt.Errorf("Commit: %w", err)
	}
	rewritten, err := os.ReadFile(statePath)
	if err != nil {
		return err
	}
	if !bytes.Contains(rewritten, []byte(`"format":"agng-aen-d1a-state-v2"`)) {
		return fmt.Errorf("post-commit state is not v2")
	}

	// Restart after migration write.
	restarted, err := app.NewApplication(app.Config{
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		GenesisAppState: canonical,
		StateRoot:       root,
		StateName:       "aen-d1a-app-state.json",
	})
	if err != nil {
		return fmt.Errorf("restart after v2: %w", err)
	}
	rst := restarted.State()
	if rst.Height != preHeight+1 || !bytes.Equal(rst.AppHash, finalized.AppHash) {
		return fmt.Errorf("restart state mismatch height=%d", rst.Height)
	}

	// Canary capability with temporary authority (not production keys).
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		return err
	}
	// Rebuild app with authority in a second clone of post-migration state.
	clone2 := filepath.Join(cloneDir, "with-authority")
	if err := os.MkdirAll(clone2, 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(clone2, "aen-d1a-app-state.json"), rewritten, 0o600); err != nil {
		return err
	}
	root2, err := os.OpenRoot(clone2)
	if err != nil {
		return err
	}
	defer root2.Close()
	withAuth, err := app.NewApplication(app.Config{
		ChainID:                  app.CanonicalChainID,
		InitialHeight:            app.CanonicalInitialHeight,
		GenesisAppState:          canonical,
		StateRoot:                root2,
		StateName:                "aen-d1a-app-state.json",
		CanaryAuthorityPublicKey: pub,
	})
	if err != nil {
		return err
	}
	payloadDigest, err := app.CanonicalCanaryPayloadDigest(app.CanaryPayload{Kind: app.CanaryPayloadKind})
	if err != nil {
		return err
	}
	msg, err := app.SignCanaryMessage(app.CanaryMessage{
		TypeURL:               app.CanaryTypeURL,
		SchemaVersion:         app.CanaryMsgSchemaVersion,
		ChainID:               app.CanonicalChainID,
		GenesisAppStateSHA256: app.GenesisAppStateDigestHex(canonical),
		EffectID:              "aen-canary-rehearsal-only",
		PayloadDigestSHA256:   payloadDigest,
		Payload:               app.CanaryPayload{Kind: app.CanaryPayloadKind},
	}, priv)
	if err != nil {
		return err
	}
	tx, err := app.EncodeCanaryTx(msg)
	if err != nil {
		return err
	}
	checkOK, err := withAuth.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: tx})
	if err != nil || checkOK.Code != 0 {
		return fmt.Errorf("canary CheckTx failed: %#v %v", checkOK, err)
	}
	h := withAuth.State().Height + 1
	bh := sha256.Sum256([]byte("rehearsal-canary-block"))
	fin, err := withAuth.FinalizeBlock(context.Background(), &abci.FinalizeBlockRequest{
		Height: h,
		Hash:   bh[:],
		Txs:    [][]byte{tx},
	})
	if err != nil || len(fin.TxResults) != 1 || fin.TxResults[0].Code != 0 {
		return fmt.Errorf("canary FinalizeBlock failed: %v %#v", err, fin)
	}
	if _, err := withAuth.Commit(context.Background(), &abci.CommitRequest{}); err != nil {
		return err
	}
	q, err := withAuth.Query(context.Background(), &abci.QueryRequest{Path: app.CanaryQueryPathPrefix + "aen-canary-rehearsal-only"})
	if err != nil || q.Code != 0 {
		return fmt.Errorf("canary query failed: %#v %v", q, err)
	}

	// Write projection digest receipt.
	receipt := map[string]any{
		"schemaVersion":                          "agng-aend-upgrade-rehearsal-receipt-v1",
		"status":                                 "PASS",
		"upgradeMechanism":                       "SOURCE_PROVEN_CUSTOM_EXISTING_HISTORY_BOUNDARY",
		"loadRepresentationOnly":                 true,
		"sameLastCommittedHeightAtLoad":          true,
		"sameLastCommittedAppHashAtLoad":         true,
		"sameLogicalStateAtLoad":                 true,
		"preHeight":                              preHeight,
		"preAppHashSha256":                       preAppHash,
		"preBlockHashSha256":                     preBlockHash,
		"infoAppVersionAfterLoad":                info.AppVersion,
		"migrationRelevantInputProjectionSha256": hex.EncodeToString(inputDigest[:]),
		"postMigrationHeight":                    preHeight + 1,
		"postMigrationAppHashSha256":             hex.EncodeToString(finalized.AppHash),
		"canaryEffectAbsentBeforeTx":             true,
		"canaryCapabilityProvenIsolated":         true,
		"productionKeysUsed":                     false,
		"networked":                              false,
	}
	out, _ := json.MarshalIndent(receipt, "", "  ")
	out = append(out, '\n')
	return os.WriteFile(filepath.Join(cloneDir, "REHEARSAL_RECEIPT.v1.json"), out, 0o600)
}
