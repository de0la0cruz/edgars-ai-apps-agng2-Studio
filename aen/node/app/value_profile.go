package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"strings"
)

// ValueGenesisAppStateSchemaVersion identifies the separately versioned,
// source-only value-bearing profile. It is deliberately not accepted by the
// D1A application constructor.
const ValueGenesisAppStateSchemaVersion = "agng-aen-value-genesis-app-state-v1"

const (
	ValueGenesisProfile          = "AGNG_AEN_VALUE_V1"
	ValueCanonicalChainID        = "agng-aen-value-1"
	ValueCanonicalNativeAssetID  = "aen:agng-aen-value-1:native:aagng:v1"
	ValueAccountBech32HRP        = "agng"
	ValueBaseDenom               = "aagng"
	ValueDisplayDenom            = "AGNG"
	ValueDisplayExponent         = 18
	ValueTotalSupplyBaseUnits    = "1000000000000000000000000"
	ValueGenesisAllocationCount  = 7
	valueGenesisDomain           = "agng/aen/value/genesis/v1"
	valueAccountAddressByteCount = 20
)

const (
	AllocationFounderOriginator       = "FOUNDER_ORIGINATOR_ALLOCATION"
	AllocationGenesisValidator        = "GENESIS_VALIDATOR_BOOTSTRAP_STAKE"
	AllocationProtocolTreasury        = "PROTOCOL_TREASURY_ALLOCATION"
	AllocationCommunityEcosystem      = "COMMUNITY_ECOSYSTEM_ALLOCATION"
	AllocationFutureValidatorSecurity = "FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION"
	AllocationDeveloperContributor    = "DEVELOPER_CONTRIBUTOR_ALLOCATION"
	AllocationDevnetLiquidityFixture  = "DEVNET_LIQUIDITY_FIXTURE"
)

type valueAllocationRule struct {
	amountBaseUnits string
	moduleAccount   string
}

var valueAllocationRules = map[string]valueAllocationRule{
	AllocationFounderOriginator: {
		amountBaseUnits: "100000000000000000000000",
	},
	AllocationGenesisValidator: {
		amountBaseUnits: "100000000000000000000000",
	},
	AllocationProtocolTreasury: {
		amountBaseUnits: "200000000000000000000000",
		moduleAccount:   "protocol_treasury",
	},
	AllocationCommunityEcosystem: {
		amountBaseUnits: "200000000000000000000000",
		moduleAccount:   "community_pool",
	},
	AllocationFutureValidatorSecurity: {
		amountBaseUnits: "150000000000000000000000",
	},
	AllocationDeveloperContributor: {
		amountBaseUnits: "100000000000000000000000",
	},
	AllocationDevnetLiquidityFixture: {
		amountBaseUnits: "150000000000000000000000",
	},
}

// ValueGenesisAppState is a strict, public-only genesis input for a future
// value-bearing AEN loader. AccountAddress values are public Bech32 encodings
// of already-existing 20-byte identifiers; no key, seed, derivation path, or
// signing material is represented here.
type ValueGenesisAppState struct {
	SchemaVersion          string           `json:"schemaVersion"`
	Profile                string           `json:"profile"`
	ChainID                string           `json:"chainId"`
	NativeAssetCanonicalID string           `json:"nativeAssetCanonicalId"`
	Bank                   ValueGenesisBank `json:"bank"`
}

// ValueGenesisBank is the complete initial-balance set. It uses strings for
// base-unit amounts so no consensus amount is narrowed to a machine integer.
type ValueGenesisBank struct {
	BaseDenom       string                   `json:"baseDenom"`
	DisplayDenom    string                   `json:"displayDenom"`
	DisplayExponent int                      `json:"displayExponent"`
	Spendable       bool                     `json:"spendable"`
	TotalSupply     string                   `json:"totalSupplyBaseUnits"`
	Allocations     []ValueGenesisAllocation `json:"allocations"`
}

// ValueGenesisAllocation binds one fixed allocation class to a public account
// identifier. ModuleAccount is null for ordinary accounts and exact for the
// two required module-account allocations.
type ValueGenesisAllocation struct {
	AllocationClass string  `json:"allocationClass"`
	AccountAddress  string  `json:"accountAddress"`
	AmountBaseUnits string  `json:"amountBaseUnits"`
	ModuleAccount   *string `json:"moduleAccount"`
}

// ParseValueGenesisAppState verifies and canonicalizes the future
// value-bearing genesis format. It is intentionally a parser only: it does
// not create a runtime, install a profile, read a key, or alter D1A behavior.
func ParseValueGenesisAppState(data []byte) (ValueGenesisAppState, []byte, error) {
	if err := rejectDuplicateJSONKeys(data); err != nil {
		return ValueGenesisAppState{}, nil, fmt.Errorf("%w: duplicate value genesis field", ErrInvalidRequest)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var state ValueGenesisAppState
	if err := decoder.Decode(&state); err != nil {
		return ValueGenesisAppState{}, nil, fmt.Errorf("%w: decode value genesis application state: %v", ErrInvalidRequest, err)
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return ValueGenesisAppState{}, nil, fmt.Errorf("%w: trailing value genesis application state", ErrInvalidRequest)
	}
	if err := validateValueGenesisAppState(state); err != nil {
		return ValueGenesisAppState{}, nil, err
	}
	canonical, err := json.Marshal(state)
	if err != nil {
		return ValueGenesisAppState{}, nil, fmt.Errorf("%w: canonicalize value genesis application state", ErrInvalidRequest)
	}
	return state, canonical, nil
}

// ValueGenesisHash binds the canonical value profile identity without sharing
// a D1A genesis domain. A future runtime must separately admit its own loader
// and activation order before this value is consumable at runtime.
func ValueGenesisHash(initialHeight int64, canonicalGenesisAppState []byte) []byte {
	return framedHash(valueGenesisDomain, []byte(ValueCanonicalChainID), int64Bytes(initialHeight), canonicalGenesisAppState)
}

func validateValueGenesisAppState(state ValueGenesisAppState) error {
	if state.SchemaVersion != ValueGenesisAppStateSchemaVersion || state.Profile != ValueGenesisProfile || state.ChainID != ValueCanonicalChainID || state.NativeAssetCanonicalID != ValueCanonicalNativeAssetID {
		return fmt.Errorf("%w: noncanonical value profile identity", ErrInvalidRequest)
	}
	bank := state.Bank
	if bank.BaseDenom != ValueBaseDenom || bank.DisplayDenom != ValueDisplayDenom || bank.DisplayExponent != ValueDisplayExponent || !bank.Spendable || bank.TotalSupply != ValueTotalSupplyBaseUnits {
		return fmt.Errorf("%w: noncanonical value bank parameters", ErrInvalidRequest)
	}
	if len(bank.Allocations) != ValueGenesisAllocationCount {
		return fmt.Errorf("%w: value genesis must contain exactly %d allocations", ErrInvalidRequest, ValueGenesisAllocationCount)
	}

	total := new(big.Int)
	seenClasses := make(map[string]struct{}, ValueGenesisAllocationCount)
	seenAddresses := make(map[string]struct{}, ValueGenesisAllocationCount)
	for _, allocation := range bank.Allocations {
		rule, known := valueAllocationRules[allocation.AllocationClass]
		if !known {
			return fmt.Errorf("%w: unknown value allocation class %q", ErrInvalidRequest, allocation.AllocationClass)
		}
		if _, duplicate := seenClasses[allocation.AllocationClass]; duplicate {
			return fmt.Errorf("%w: duplicate value allocation class %q", ErrInvalidRequest, allocation.AllocationClass)
		}
		seenClasses[allocation.AllocationClass] = struct{}{}
		if allocation.AmountBaseUnits != rule.amountBaseUnits {
			return fmt.Errorf("%w: allocation %q has a noncanonical amount", ErrInvalidRequest, allocation.AllocationClass)
		}
		amount, err := parsePositiveValueBaseUnits(allocation.AmountBaseUnits)
		if err != nil {
			return fmt.Errorf("%w: allocation %q amount: %v", ErrInvalidRequest, allocation.AllocationClass, err)
		}
		total.Add(total, amount)

		if rule.moduleAccount == "" {
			if allocation.ModuleAccount != nil {
				return fmt.Errorf("%w: ordinary allocation %q cannot bind a module account", ErrInvalidRequest, allocation.AllocationClass)
			}
		} else if allocation.ModuleAccount == nil || *allocation.ModuleAccount != rule.moduleAccount {
			return fmt.Errorf("%w: allocation %q must bind module account %q", ErrInvalidRequest, allocation.AllocationClass, rule.moduleAccount)
		}

		if _, err := DecodeValueAccountAddress(allocation.AccountAddress); err != nil {
			return fmt.Errorf("%w: allocation %q address: %v", ErrInvalidRequest, allocation.AllocationClass, err)
		}
		if _, duplicate := seenAddresses[allocation.AccountAddress]; duplicate {
			return fmt.Errorf("%w: duplicate public allocation address", ErrInvalidRequest)
		}
		seenAddresses[allocation.AccountAddress] = struct{}{}
	}
	if len(seenClasses) != len(valueAllocationRules) {
		return fmt.Errorf("%w: incomplete value allocation class set", ErrInvalidRequest)
	}
	if total.String() != ValueTotalSupplyBaseUnits {
		return fmt.Errorf("%w: allocation total does not conserve supply", ErrInvalidRequest)
	}
	return nil
}

func parsePositiveValueBaseUnits(value string) (*big.Int, error) {
	if value == "" || value[0] == '0' {
		return nil, errors.New("must be a nonzero decimal integer without a leading zero")
	}
	for _, character := range value {
		if character < '0' || character > '9' {
			return nil, errors.New("must be a decimal integer")
		}
	}
	parsed, ok := new(big.Int).SetString(value, 10)
	if !ok || parsed.Sign() <= 0 {
		return nil, errors.New("must be a positive decimal integer")
	}
	return parsed, nil
}

const bech32Charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"

// ModuleAccountAddressBytes derives the deterministic 20-byte public module
// account identifier for an exact registered module name under the value
// profile. It uses the domain-separated module address law:
//
//	first 20 bytes of SHA-256("agng/aen/value/module-account/v1" || 0x00 || name)
//
// This creates no private key and is independent of the D1A profile.
func ModuleAccountAddressBytes(moduleName string) ([]byte, error) {
	if moduleName != "protocol_treasury" && moduleName != "community_pool" {
		return nil, fmt.Errorf("%w: unregistered value module account %q", ErrInvalidRequest, moduleName)
	}
	h := sha256.New()
	_, _ = h.Write([]byte("agng/aen/value/module-account/v1"))
	_, _ = h.Write([]byte{0})
	_, _ = h.Write([]byte(moduleName))
	sum := h.Sum(nil)
	out := make([]byte, valueAccountAddressByteCount)
	copy(out, sum[:valueAccountAddressByteCount])
	return out, nil
}

// EncodeModuleAccountAddress returns the canonical agng Bech32 address for a
// registered value-profile module account name.
func EncodeModuleAccountAddress(moduleName string) (string, error) {
	id, err := ModuleAccountAddressBytes(moduleName)
	if err != nil {
		return "", err
	}
	return EncodeValueAccountAddress(id)
}

// EncodeValueAccountAddress encodes an already-existing public 20-byte
// account identifier. It cannot derive a key or create an account.
func EncodeValueAccountAddress(accountID []byte) (string, error) {
	if len(accountID) != valueAccountAddressByteCount {
		return "", fmt.Errorf("account identifier must be %d bytes", valueAccountAddressByteCount)
	}
	data, err := convertBech32Bits(accountID, 8, 5, true)
	if err != nil {
		return "", err
	}
	checksum := createBech32Checksum(ValueAccountBech32HRP, data)
	encoded := make([]byte, 0, len(ValueAccountBech32HRP)+1+len(data)+len(checksum))
	encoded = append(encoded, ValueAccountBech32HRP...)
	encoded = append(encoded, '1')
	for _, value := range append(data, checksum...) {
		encoded = append(encoded, bech32Charset[value])
	}
	return string(encoded), nil
}

// DecodeValueAccountAddress validates an all-lowercase Bech32 address with
// the exact agng HRP and a 20-byte public account identifier.
func DecodeValueAccountAddress(address string) ([]byte, error) {
	if len(address) < 8 || len(address) > 90 || strings.ToLower(address) != address {
		return nil, errors.New("address must be lowercase Bech32")
	}
	separator := strings.LastIndexByte(address, '1')
	if separator <= 0 || separator+7 > len(address) {
		return nil, errors.New("invalid Bech32 separator or checksum length")
	}
	hrp := address[:separator]
	if hrp != ValueAccountBech32HRP {
		return nil, fmt.Errorf("Bech32 HRP must be %q", ValueAccountBech32HRP)
	}
	for _, character := range hrp {
		if character < 33 || character > 126 {
			return nil, errors.New("invalid Bech32 HRP character")
		}
	}
	data := make([]byte, 0, len(address)-separator-1)
	for _, character := range address[separator+1:] {
		index := strings.IndexRune(bech32Charset, character)
		if index < 0 {
			return nil, errors.New("invalid Bech32 data character")
		}
		data = append(data, byte(index))
	}
	if bech32Polymod(append(bech32HRPExpand(hrp), data...)) != 1 {
		return nil, errors.New("invalid Bech32 checksum")
	}
	accountID, err := convertBech32Bits(data[:len(data)-6], 5, 8, false)
	if err != nil {
		return nil, fmt.Errorf("decode Bech32 account identifier: %w", err)
	}
	if len(accountID) != valueAccountAddressByteCount {
		return nil, fmt.Errorf("account identifier must be %d bytes", valueAccountAddressByteCount)
	}
	canonical, err := EncodeValueAccountAddress(accountID)
	if err != nil {
		return nil, err
	}
	if canonical != address {
		return nil, errors.New("noncanonical Bech32 account address")
	}
	return accountID, nil
}

func bech32HRPExpand(hrp string) []byte {
	expanded := make([]byte, 0, len(hrp)*2+1)
	for _, character := range hrp {
		expanded = append(expanded, byte(character>>5))
	}
	expanded = append(expanded, 0)
	for _, character := range hrp {
		expanded = append(expanded, byte(character&31))
	}
	return expanded
}

func bech32Polymod(values []byte) uint32 {
	checksum := uint32(1)
	for _, value := range values {
		top := checksum >> 25
		checksum = (checksum&0x1ffffff)<<5 ^ uint32(value)
		if top&1 != 0 {
			checksum ^= 0x3b6a57b2
		}
		if top&2 != 0 {
			checksum ^= 0x26508e6d
		}
		if top&4 != 0 {
			checksum ^= 0x1ea119fa
		}
		if top&8 != 0 {
			checksum ^= 0x3d4233dd
		}
		if top&16 != 0 {
			checksum ^= 0x2a1462b3
		}
	}
	return checksum
}

func createBech32Checksum(hrp string, data []byte) []byte {
	values := append(bech32HRPExpand(hrp), data...)
	values = append(values, make([]byte, 6)...)
	mod := bech32Polymod(values) ^ 1
	checksum := make([]byte, 6)
	for index := range checksum {
		checksum[index] = byte((mod >> (5 * (5 - index))) & 31)
	}
	return checksum
}

func convertBech32Bits(data []byte, fromBits, toBits uint, pad bool) ([]byte, error) {
	var accumulator uint
	var bits uint
	maxValue := uint((1 << toBits) - 1)
	maxAccumulator := uint((1 << (fromBits + toBits - 1)) - 1)
	converted := make([]byte, 0, (len(data)*int(fromBits)+int(toBits)-1)/int(toBits))
	for _, value := range data {
		if uint(value)>>fromBits != 0 {
			return nil, errors.New("input contains a value outside its bit width")
		}
		accumulator = ((accumulator << fromBits) | uint(value)) & maxAccumulator
		bits += fromBits
		for bits >= toBits {
			bits -= toBits
			converted = append(converted, byte((accumulator>>bits)&maxValue))
		}
	}
	if pad {
		if bits > 0 {
			converted = append(converted, byte((accumulator<<(toBits-bits))&maxValue))
		}
	} else if bits >= fromBits || ((accumulator<<(toBits-bits))&maxValue) != 0 {
		return nil, errors.New("nonzero padding")
	}
	return converted, nil
}
