package app

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestValueGenesisProfileCanonicalizesSevenPublicAllocations(t *testing.T) {
	t.Parallel()
	state := validValueGenesisState(t)
	encoded, err := json.Marshal(state)
	requireNoError(t, err)

	parsed, canonical, err := ParseValueGenesisAppState(encoded)
	requireNoError(t, err)
	if !bytes.Equal(encoded, canonical) {
		t.Fatalf("canonical value genesis changed: got %s want %s", canonical, encoded)
	}
	if parsed.ChainID != ValueCanonicalChainID || len(parsed.Bank.Allocations) != ValueGenesisAllocationCount {
		t.Fatalf("parsed unexpected value genesis: %#v", parsed)
	}
	firstHash := ValueGenesisHash(1, canonical)
	secondHash := ValueGenesisHash(1, bytes.Clone(canonical))
	if !bytes.Equal(firstHash, secondHash) {
		t.Fatal("value genesis hash is not deterministic")
	}
	if bytes.Equal(firstHash, GenesisHash(ValueCanonicalChainID, 1, canonical)) {
		t.Fatal("value genesis hash reused the D1A genesis domain")
	}
}

func TestValueGenesisProfileRejectsMalformedOrIncompleteBindings(t *testing.T) {
	t.Parallel()
	tests := map[string]func(*ValueGenesisAppState){
		"wrong profile": func(state *ValueGenesisAppState) {
			state.Profile = GenesisProfile
		},
		"wrong bech32 hrp": func(state *ValueGenesisAppState) {
			state.Bank.Allocations[0].AccountAddress = "cosmos" + strings.TrimPrefix(state.Bank.Allocations[0].AccountAddress, ValueAccountBech32HRP)
		},
		"duplicate public address": func(state *ValueGenesisAppState) {
			state.Bank.Allocations[1].AccountAddress = state.Bank.Allocations[0].AccountAddress
		},
		"missing required module account": func(state *ValueGenesisAppState) {
			state.Bank.Allocations[2].ModuleAccount = nil
		},
		"wrong allocation amount": func(state *ValueGenesisAppState) {
			state.Bank.Allocations[6].AmountBaseUnits = "150000000000000000000001"
		},
		"incomplete supply": func(state *ValueGenesisAppState) {
			state.Bank.TotalSupply = "999"
		},
		"not spendable": func(state *ValueGenesisAppState) {
			state.Bank.Spendable = false
		},
	}
	for name, mutate := range tests {
		mutate := mutate
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			state := validValueGenesisState(t)
			mutate(&state)
			encoded, err := json.Marshal(state)
			requireNoError(t, err)
			if _, _, err := ParseValueGenesisAppState(encoded); err == nil {
				t.Fatal("ParseValueGenesisAppState accepted an invalid value genesis")
			}
		})
	}
}

func TestValueProfileAndD1AProfilesRemainDisjoint(t *testing.T) {
	t.Parallel()
	valueGenesis, err := json.Marshal(validValueGenesisState(t))
	requireNoError(t, err)
	if _, _, err := ParseGenesisAppState(valueGenesis); err == nil {
		t.Fatal("D1A parser accepted a value-bearing genesis")
	}
	if _, _, err := ParseValueGenesisAppState(testGenesis); err == nil {
		t.Fatal("value parser accepted a D1A genesis")
	}
}

func TestValueAccountAddressRoundTripAndRejectsNoncanonicalInput(t *testing.T) {
	t.Parallel()
	identifier := bytes.Repeat([]byte{0x42}, valueAccountAddressByteCount)
	address, err := EncodeValueAccountAddress(identifier)
	requireNoError(t, err)
	decoded, err := DecodeValueAccountAddress(address)
	requireNoError(t, err)
	if !bytes.Equal(decoded, identifier) {
		t.Fatalf("decoded account identifier = %x, want %x", decoded, identifier)
	}
	for _, invalid := range []string{
		strings.ToUpper(address),
		"cosmos" + strings.TrimPrefix(address, ValueAccountBech32HRP),
		address[:len(address)-1] + "q",
		"agng1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
	} {
		if _, err := DecodeValueAccountAddress(invalid); err == nil {
			t.Fatalf("DecodeValueAccountAddress accepted %q", invalid)
		}
	}
}

func validValueGenesisState(t *testing.T) ValueGenesisAppState {
	t.Helper()
	addresses := make([]string, ValueGenesisAllocationCount)
	for index := range addresses {
		address, err := EncodeValueAccountAddress(bytes.Repeat([]byte{byte(index + 1)}, valueAccountAddressByteCount))
		requireNoError(t, err)
		addresses[index] = address
	}
	protocolTreasury := "protocol_treasury"
	communityPool := "community_pool"
	return ValueGenesisAppState{
		SchemaVersion:          ValueGenesisAppStateSchemaVersion,
		Profile:                ValueGenesisProfile,
		ChainID:                ValueCanonicalChainID,
		NativeAssetCanonicalID: ValueCanonicalNativeAssetID,
		Bank: ValueGenesisBank{
			BaseDenom:       ValueBaseDenom,
			DisplayDenom:    ValueDisplayDenom,
			DisplayExponent: ValueDisplayExponent,
			Spendable:       true,
			TotalSupply:     ValueTotalSupplyBaseUnits,
			Allocations: []ValueGenesisAllocation{
				{AllocationClass: AllocationFounderOriginator, AccountAddress: addresses[0], AmountBaseUnits: "100000000000000000000000", ModuleAccount: nil},
				{AllocationClass: AllocationGenesisValidator, AccountAddress: addresses[1], AmountBaseUnits: "100000000000000000000000", ModuleAccount: nil},
				{AllocationClass: AllocationProtocolTreasury, AccountAddress: addresses[2], AmountBaseUnits: "200000000000000000000000", ModuleAccount: &protocolTreasury},
				{AllocationClass: AllocationCommunityEcosystem, AccountAddress: addresses[3], AmountBaseUnits: "200000000000000000000000", ModuleAccount: &communityPool},
				{AllocationClass: AllocationFutureValidatorSecurity, AccountAddress: addresses[4], AmountBaseUnits: "150000000000000000000000", ModuleAccount: nil},
				{AllocationClass: AllocationDeveloperContributor, AccountAddress: addresses[5], AmountBaseUnits: "100000000000000000000000", ModuleAccount: nil},
				{AllocationClass: AllocationDevnetLiquidityFixture, AccountAddress: addresses[6], AmountBaseUnits: "150000000000000000000000", ModuleAccount: nil},
			},
		},
	}
}

func TestModuleAccountAddressDeterministicAndDistinct(t *testing.T) {
	a, err := ModuleAccountAddressBytes("protocol_treasury")
	if err != nil {
		t.Fatal(err)
	}
	b, err := ModuleAccountAddressBytes("community_pool")
	if err != nil {
		t.Fatal(err)
	}
	if len(a) != 20 || len(b) != 20 {
		t.Fatalf("len %d %d", len(a), len(b))
	}
	if string(a) == string(b) {
		t.Fatal("module addresses must be distinct")
	}
	a2, _ := ModuleAccountAddressBytes("protocol_treasury")
	if string(a) != string(a2) {
		t.Fatal("not deterministic")
	}
	if _, err := ModuleAccountAddressBytes("not_registered"); err == nil {
		t.Fatal("expected error")
	}
	enc, err := EncodeModuleAccountAddress("protocol_treasury")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := DecodeValueAccountAddress(enc); err != nil {
		t.Fatal(err)
	}
}
