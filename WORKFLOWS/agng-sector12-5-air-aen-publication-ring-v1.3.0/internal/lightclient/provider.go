package lightclient

import (
	"context"
	"errors"
	"fmt"

	"github.com/cometbft/cometbft/light/provider"
	httpprovider "github.com/cometbft/cometbft/light/provider/http"
	"github.com/cometbft/cometbft/types"
)

var ErrEvidenceBroadcastDisabled = errors.New("evidence broadcast disabled by read-only provider")

type ReadOnlyProvider struct {
	domainID string
	inner    provider.Provider
}

func NewReadOnlyProvider(domainID string, inner provider.Provider) (*ReadOnlyProvider, error) {
	if domainID == "" || inner == nil {
		return nil, errors.New("read-only provider requires domain and delegate")
	}
	return &ReadOnlyProvider{domainID: domainID, inner: inner}, nil
}

func (p *ReadOnlyProvider) ChainID() string {
	return p.inner.ChainID()
}

func (p *ReadOnlyProvider) LightBlock(ctx context.Context, height int64) (*types.LightBlock, error) {
	return p.inner.LightBlock(ctx, height)
}

func (p *ReadOnlyProvider) ReportEvidence(context.Context, types.Evidence) error {
	return fmt.Errorf("%w: %s", ErrEvidenceBroadcastDisabled, p.domainID)
}

type ProviderFactory func(gateway Gateway, chainID string) (provider.Provider, error)

func HTTPProviderFactory(gateway Gateway, chainID string) (provider.Provider, error) {
	return httpprovider.New(chainID, gateway.BaseURL)
}
