// Command fork-a-step1-public-bind creates Owner-bound local role keys inside
// an isolated keystore (secrets never printed) and emits only public addresses
// for Fork A Step-1 binding under AGNG_AEN_VALUE_V1.
//go:build ignore

package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"golang.org/x/crypto/sha3"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

type roleSpec struct {
	Role            string  `json:"role"`
	KeyID           string  `json:"key_id,omitempty"`
	AllocationClass string  `json:"allocation_class"`
	AmountBaseUnits string  `json:"amount_base_units"`
	ModuleAccount   *string `json:"module_account"`
	Source          string  `json:"source"`
}

type publicRole struct {
	Role            string  `json:"role"`
	AllocationClass string  `json:"allocation_class"`
	AmountBaseUnits string  `json:"amount_base_units"`
	ModuleAccount   *string `json:"module_account"`
	AccountAddress  string  `json:"account_address"`
	AccountIDHex    string  `json:"account_id_hex"`
	Source          string  `json:"source"`
	KeyID           string  `json:"key_id,omitempty"`
	PublicKeySHA256 string  `json:"public_key_sha256,omitempty"`
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	runtimeDir := filepath.Join(home, "Library", "Application Support", "agng", "fork-a-step1-signer", "v1")
	keyDir := filepath.Join(runtimeDir, "keys")
	if err := os.MkdirAll(keyDir, 0o700); err != nil {
		return err
	}
	// ensure no world access
	_ = os.Chmod(runtimeDir, 0o700)
	_ = os.Chmod(keyDir, 0o700)

	roles := []roleSpec{
		{Role: "founder", KeyID: "fork-a-founder-v1", AllocationClass: app.AllocationFounderOriginator, AmountBaseUnits: "100000000000000000000000", Source: "OWNER_BOUND_ISOLATED_LOCAL_SIGNER"},
		{Role: "validator_operator", KeyID: "fork-a-validator-operator-v1", AllocationClass: app.AllocationGenesisValidator, AmountBaseUnits: "100000000000000000000000", Source: "OWNER_BOUND_ISOLATED_LOCAL_SIGNER"},
		{Role: "protocol_treasury", AllocationClass: app.AllocationProtocolTreasury, AmountBaseUnits: "200000000000000000000000", ModuleAccount: strPtr("protocol_treasury"), Source: "DETERMINISTIC_REGISTERED_MODULE_ACCOUNT"},
		{Role: "community_pool", AllocationClass: app.AllocationCommunityEcosystem, AmountBaseUnits: "200000000000000000000000", ModuleAccount: strPtr("community_pool"), Source: "DETERMINISTIC_REGISTERED_MODULE_ACCOUNT"},
		{Role: "future_validator_security", KeyID: "fork-a-future-validator-security-v1", AllocationClass: app.AllocationFutureValidatorSecurity, AmountBaseUnits: "150000000000000000000000", Source: "OWNER_BOUND_ISOLATED_LOCAL_SIGNER"},
		{Role: "developer_contributor", KeyID: "fork-a-developer-contributor-v1", AllocationClass: app.AllocationDeveloperContributor, AmountBaseUnits: "100000000000000000000000", Source: "OWNER_BOUND_ISOLATED_LOCAL_SIGNER"},
		{Role: "devnet_liquidity", KeyID: "fork-a-devnet-liquidity-v1", AllocationClass: app.AllocationDevnetLiquidityFixture, AmountBaseUnits: "150000000000000000000000", Source: "OWNER_BOUND_ISOLATED_LOCAL_SIGNER"},
	}

	out := make([]publicRole, 0, len(roles))
	seen := map[string]struct{}{}
	for _, r := range roles {
		var (
			id   []byte
			addr string
			pubH string
		)
		if r.ModuleAccount != nil {
			id, err = app.ModuleAccountAddressBytes(*r.ModuleAccount)
			if err != nil {
				return err
			}
			addr, err = app.EncodeValueAccountAddress(id)
			if err != nil {
				return err
			}
		} else {
			id, pubH, err = ensureKey(keyDir, r.KeyID)
			if err != nil {
				return err
			}
			addr, err = app.EncodeValueAccountAddress(id)
			if err != nil {
				return err
			}
		}
		if _, err := app.DecodeValueAccountAddress(addr); err != nil {
			return fmt.Errorf("%s: %w", r.Role, err)
		}
		if _, dup := seen[addr]; dup {
			return fmt.Errorf("duplicate address for role %s", r.Role)
		}
		seen[addr] = struct{}{}
		out = append(out, publicRole{
			Role:            r.Role,
			AllocationClass: r.AllocationClass,
			AmountBaseUnits: r.AmountBaseUnits,
			ModuleAccount:   r.ModuleAccount,
			AccountAddress:  addr,
			AccountIDHex:    hex.EncodeToString(id),
			Source:          r.Source,
			KeyID:           r.KeyID,
			PublicKeySHA256: pubH,
		})
	}

	result := map[string]any{
		"schema":                 "FORK_A_STEP1_PUBLIC_ADDRESS_SET.v1",
		"issued_at":              time.Now().UTC().Format(time.RFC3339Nano),
		"profile":                app.ValueGenesisProfile,
		"chain_id":               app.ValueCanonicalChainID,
		"account_bech32_hrp":     app.ValueAccountBech32HRP,
		"key_algorithm":          "eth_secp256k1",
		"bip44_coin_type":        60,
		"private_material_count": 0,
		"signer_runtime_dir":     runtimeDir,
		"note":                   "Secrets if any remain only under signer_runtime_dir/keys with mode 0600; this document contains public data only.",
		"roles":                  out,
	}
	publicPath := filepath.Join(runtimeDir, "public_addresses.v1.json")
	body, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		return err
	}
	body = append(body, '\n')
	if err := os.WriteFile(publicPath, body, 0o600); err != nil {
		return err
	}
	// stdout: public only
	_, err = os.Stdout.Write(body)
	return err
}

func ensureKey(keyDir, keyID string) (accountID []byte, pubSHA string, err error) {
	keyPath := filepath.Join(keyDir, keyID+".secp256k1.priv")
	pubPath := filepath.Join(keyDir, keyID+".secp256k1.pub")
	if st, e := os.Stat(keyPath); e == nil && st.Mode().IsRegular() {
		// Re-derive public from stored private without printing private.
		privBytes, e := os.ReadFile(keyPath)
		if e != nil {
			return nil, "", e
		}
		if len(privBytes) != 32 {
			return nil, "", fmt.Errorf("corrupt key length for %s", keyID)
		}
		var priv secp256k1.PrivateKey
		if overflow := priv.Key.SetByteSlice(privBytes); overflow {
			return nil, "", fmt.Errorf("invalid private scalar for %s", keyID)
		}
		return accountIDFromPriv(&priv)
	}
	priv, err := secp256k1.GeneratePrivateKey()
	if err != nil {
		// fallback using rand if GeneratePrivateKey unavailable path
		var b [32]byte
		if _, err := rand.Read(b[:]); err != nil {
			return nil, "", err
		}
		priv = secp256k1.PrivKeyFromBytes(b[:])
	}
	privBytes := priv.Serialize()
	if err := os.WriteFile(keyPath, privBytes, 0o600); err != nil {
		return nil, "", err
	}
	id, pubH, err := accountIDFromPriv(priv)
	if err != nil {
		return nil, "", err
	}
	// store public key uncompressed for audit (public)
	pub := priv.PubKey().SerializeUncompressed()
	_ = os.WriteFile(pubPath, pub, 0o600)
	_ = pubH
	// wipe note: Go will GC; we never print privBytes
	for i := range privBytes {
		privBytes[i] = 0
	}
	return id, pubH, nil
}

func accountIDFromPriv(priv *secp256k1.PrivateKey) ([]byte, string, error) {
	pub := priv.PubKey().SerializeUncompressed()
	h := sha3.NewLegacyKeccak256()
	_, _ = h.Write(pub[1:])
	sum := h.Sum(nil)
	id := make([]byte, 20)
	copy(id, sum[12:])
	pubHash := sha256.Sum256(pub)
	return id, hex.EncodeToString(pubHash[:]), nil
}

func strPtr(s string) *string { return &s }
