package lightclient

import (
	"context"
	"errors"
	"testing"

	"github.com/cometbft/cometbft/types"
)

func TestReadOnlyProviderNeverDelegatesEvidenceBroadcast(t *testing.T) {
	delegate := &mapProvider{chainID: ExpectedChainID, blocks: map[int64]*types.LightBlock{}, errors: map[int64]error{}}
	wrapped, err := NewReadOnlyProvider("local", delegate)
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapped.ReportEvidence(context.Background(), nil); !errors.Is(err, ErrEvidenceBroadcastDisabled) {
		t.Fatalf("unexpected report result: %v", err)
	}
	if delegate.reportCalls != 0 {
		t.Fatalf("delegate broadcast invoked %d times", delegate.reportCalls)
	}
}
