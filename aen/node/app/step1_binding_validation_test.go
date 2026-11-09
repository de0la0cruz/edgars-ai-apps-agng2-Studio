package app

import (
	_ "embed"
	"testing"
)

//go:embed testdata/fork-a-step1-value-genesis-app-state.json
var step1OwnerBoundGenesis []byte

func TestStep1OwnerBoundGenesisParses(t *testing.T) {
	st, can, err := ParseValueGenesisAppState(step1OwnerBoundGenesis)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if st.ChainID != ValueCanonicalChainID || st.Profile != ValueGenesisProfile {
		t.Fatalf("identity")
	}
	if len(st.Bank.Allocations) != 7 || len(can) == 0 {
		t.Fatalf("alloc/can")
	}
}
