//go:build ignore

// Command aen-state-migrate-v1-to-v038 rewrites a CometBFT state.db that was
// produced by an unsupported v1.x runtime so that a supported v0.38-family
// node can Load() the same chain/history without regenerating genesis.
//
// Usage:
//
//	aen-state-migrate-v1-to-v038 -state-db /path/to/data/state.db [-dry-run]
//
// Safe constraints:
//   - Does not touch blockstore, evidence, WAL, app state, or validator keys.
//   - Operates only on state.db keys (stateKey, validatorsKey:*, consensusParamsKey:*).
//   - Must be run against a cold copy or a stopped production home under an exact fence.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	dbm "github.com/cometbft/cometbft-db"
	sm "github.com/cometbft/cometbft/state"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/storemigrate"
)

func main() {
	stateDBPath := flag.String("state-db", "", "path to state.db directory (pebbledb)")
	dryRun := flag.Bool("dry-run", false, "scan and report without writing")
	verify := flag.Bool("verify", true, "after rewrite, open with sm.Store.Load")
	backend := flag.String("backend", "pebbledb", "db backend (pebbledb|goleveldb)")
	flag.Parse()

	if strings.TrimSpace(*stateDBPath) == "" {
		fmt.Fprintln(os.Stderr, "usage: aen-state-migrate-v1-to-v038 -state-db /path/to/data/state.db")
		os.Exit(2)
	}
	abs, err := filepath.Abs(*stateDBPath)
	if err != nil {
		fatal(err)
	}
	if st, err := os.Stat(abs); err != nil || !st.IsDir() {
		fatal(fmt.Errorf("state-db must be an existing directory: %s", abs))
	}

	// cometbft-db NewDB(name, backend, dir) opens dir/name.db
	parent := filepath.Dir(abs)
	base := filepath.Base(abs)
	name := strings.TrimSuffix(base, ".db")
	if name == base {
		// path was .../data/state without suffix → treat path as dir and name=state
		parent = abs
		name = "state"
	}

	db, err := dbm.NewDB(name, dbm.BackendType(*backend), parent)
	if err != nil {
		fatal(fmt.Errorf("open db %s/%s.db: %w", parent, name, err))
	}
	defer db.Close()

	report := storemigrate.Report{}
	batch := db.NewBatch()
	defer batch.Close()

	iter, err := db.Iterator(nil, nil)
	if err != nil {
		fatal(err)
	}

	for ; iter.Valid(); iter.Next() {
		key := append([]byte(nil), iter.Key()...)
		value := append([]byte(nil), iter.Value()...)
		report.KeysScanned++

		out, rewritten, vals, err := storemigrate.MigrateStateDBKey(key, value)
		if err != nil {
			_ = iter.Close()
			fatal(fmt.Errorf("key %q: %w", string(key), err))
		}
		if !rewritten {
			report.SkippedUnchangedKeys++
			continue
		}
		report.KeysRewritten++
		report.ValidatorsRewritten += vals
		if string(key) == "stateKey" {
			report.StateKeyRewritten = true
		}
		if strings.HasPrefix(string(key), "consensusParamsKey:") {
			report.ConsensusParamsSeen++
		}
		if !*dryRun {
			if err := batch.Set(key, out); err != nil {
				_ = iter.Close()
				fatal(err)
			}
		}
	}
	if err := iter.Error(); err != nil {
		_ = iter.Close()
		fatal(err)
	}
	if err := iter.Close(); err != nil {
		fatal(err)
	}
	if !*dryRun && report.KeysRewritten > 0 {
		if err := batch.WriteSync(); err != nil {
			fatal(err)
		}
	}

	verifyOK := false
	var verifyHeight int64
	var verifyChain string
	var verifyErr string
	if *verify {
		if *dryRun {
			verifyErr = "skipped: dry-run does not rewrite before Load"
		} else {
			store := sm.NewStore(db, sm.StoreOptions{DiscardABCIResponses: true})
			st, err := store.Load()
			if err != nil {
				verifyErr = err.Error()
			} else if st.IsEmpty() {
				verifyErr = "loaded empty state"
			} else if st.Validators == nil || st.Validators.Size() == 0 {
				verifyErr = "validators empty after load"
			} else {
				verifyOK = true
				verifyHeight = st.LastBlockHeight
				verifyChain = st.ChainID
			}
		}
	}

	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	_ = enc.Encode(map[string]any{
		"tool":                   "aen-state-migrate-v1-to-v038",
		"state_db":               abs,
		"backend":                *backend,
		"dry_run":                *dryRun,
		"keys_scanned":           report.KeysScanned,
		"keys_rewritten":         report.KeysRewritten,
		"validators_rewritten":   report.ValidatorsRewritten,
		"consensus_params_seen":  report.ConsensusParamsSeen,
		"state_key_rewritten":    report.StateKeyRewritten,
		"skipped_unchanged_keys": report.SkippedUnchangedKeys,
		"verify_ok":              verifyOK,
		"verify_height":          verifyHeight,
		"verify_chain_id":        verifyChain,
		"verify_error":           verifyErr,
	})
	if *verify && !verifyOK {
		os.Exit(1)
	}
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "FATAL:", err)
	os.Exit(1)
}
