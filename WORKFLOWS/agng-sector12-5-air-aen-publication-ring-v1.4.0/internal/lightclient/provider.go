package lightclient

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/cometbft/cometbft/light/provider"
	httpprovider "github.com/cometbft/cometbft/light/provider/http"
	rpchttp "github.com/cometbft/cometbft/rpc/client/http"
	rpcjsonclient "github.com/cometbft/cometbft/rpc/jsonrpc/client"
	"github.com/cometbft/cometbft/types"
)

var ErrEvidenceBroadcastDisabled = errors.New("evidence broadcast disabled by read-only provider")

type ProviderDiagnostic struct {
	DomainID       string `json:"domainId"`
	Height         int64  `json:"height"`
	HTTPStatus     int    `json:"httpStatus"`
	AttemptCount   int    `json:"attemptCount"`
	RetryExhausted bool   `json:"retryExhausted"`
}

type TransientHTTPStatusError struct {
	Diagnostic ProviderDiagnostic
}

func (e *TransientHTTPStatusError) Error() string {
	return fmt.Sprintf(
		"paced gateway transient response exhausted: domain=%s height=%d http_status=%d attempts=%d",
		e.Diagnostic.DomainID,
		e.Diagnostic.Height,
		e.Diagnostic.HTTPStatus,
		e.Diagnostic.AttemptCount,
	)
}

func (e *TransientHTTPStatusError) Unwrap() error {
	return provider.ErrNoResponse
}

type providerRequestMetadata struct {
	DomainID string
	Height   int64
}

type providerRequestContextKey struct{}

type providerDiagnosticsSource interface {
	ProviderDiagnostics() []ProviderDiagnostic
}

type pacedRoundTripper struct {
	domainID string
	policy   ProviderTransportPolicy
	base     http.RoundTripper
	inflight chan struct{}

	scheduleMu sync.Mutex
	lastStart  time.Time
	now        func() time.Time
	wait       func(context.Context, time.Duration) error

	diagnosticsMu sync.Mutex
	diagnostics   []ProviderDiagnostic
}

func newPacedRoundTripper(domainID string, policy ProviderTransportPolicy, base http.RoundTripper) (*pacedRoundTripper, error) {
	return newPacedRoundTripperWithClock(domainID, policy, base, time.Now, waitForContext)
}

func newPacedRoundTripperWithClock(
	domainID string,
	policy ProviderTransportPolicy,
	base http.RoundTripper,
	now func() time.Time,
	wait func(context.Context, time.Duration) error,
) (*pacedRoundTripper, error) {
	if domainID == "" || base == nil || now == nil || wait == nil {
		return nil, errors.New("paced provider transport requires domain, delegate, clock, and waiter")
	}
	if err := ValidateProviderTransportPolicy(policy); err != nil {
		return nil, err
	}
	return &pacedRoundTripper{
		domainID: domainID,
		policy:   policy,
		base:     base,
		inflight: make(chan struct{}, policy.MaxInFlight),
		now:      now,
		wait:     wait,
	}, nil
}

func (t *pacedRoundTripper) RoundTrip(request *http.Request) (*http.Response, error) {
	if request == nil {
		return nil, errors.New("paced provider transport received nil request")
	}
	metadata, ok := request.Context().Value(providerRequestContextKey{}).(providerRequestMetadata)
	if !ok || metadata.DomainID != t.domainID || metadata.Height < 0 {
		return nil, errors.New("paced provider request metadata missing or mismatched")
	}
	if request.Method != http.MethodPost {
		return nil, errors.New("paced provider transport permits JSON-RPC POST only")
	}
	if request.Body != nil && request.Body != http.NoBody && request.GetBody == nil {
		return nil, errors.New("paced provider request body is not replayable")
	}

	select {
	case t.inflight <- struct{}{}:
		defer func() { <-t.inflight }()
	case <-request.Context().Done():
		return nil, request.Context().Err()
	}
	if request.Body != nil {
		defer request.Body.Close()
	}

	for attempt := 1; attempt <= t.policy.MaxAttempts; attempt++ {
		if err := t.waitForPacedStart(request.Context()); err != nil {
			return nil, err
		}
		attemptRequest, err := cloneRequestForAttempt(request)
		if err != nil {
			return nil, err
		}
		response, err := t.base.RoundTrip(attemptRequest)
		if err != nil {
			return nil, err
		}
		if !isTransientHTTPStatus(response.StatusCode) {
			return response, nil
		}
		if response.Body != nil {
			_ = response.Body.Close()
		}
		diagnostic := ProviderDiagnostic{
			DomainID:       metadata.DomainID,
			Height:         metadata.Height,
			HTTPStatus:     response.StatusCode,
			AttemptCount:   attempt,
			RetryExhausted: attempt == t.policy.MaxAttempts,
		}
		t.recordDiagnostic(diagnostic)
		if diagnostic.RetryExhausted {
			return nil, &TransientHTTPStatusError{Diagnostic: diagnostic}
		}
		backoff := time.Duration(t.policy.BackoffMilliseconds[attempt-1]) * time.Millisecond
		if err := t.wait(request.Context(), backoff); err != nil {
			return nil, err
		}
	}
	return nil, errors.New("paced provider retry loop exhausted without terminal result")
}

func (t *pacedRoundTripper) waitForPacedStart(ctx context.Context) error {
	t.scheduleMu.Lock()
	defer t.scheduleMu.Unlock()
	now := t.now()
	if !t.lastStart.IsZero() {
		earliest := t.lastStart.Add(time.Second / time.Duration(t.policy.MaxRequestsPerSecond))
		if delay := earliest.Sub(now); delay > 0 {
			if err := t.wait(ctx, delay); err != nil {
				return err
			}
			now = t.now()
		}
	}
	t.lastStart = now
	return nil
}

func (t *pacedRoundTripper) recordDiagnostic(diagnostic ProviderDiagnostic) {
	t.diagnosticsMu.Lock()
	defer t.diagnosticsMu.Unlock()
	t.diagnostics = append(t.diagnostics, diagnostic)
}

func (t *pacedRoundTripper) ProviderDiagnostics() []ProviderDiagnostic {
	t.diagnosticsMu.Lock()
	defer t.diagnosticsMu.Unlock()
	return append([]ProviderDiagnostic(nil), t.diagnostics...)
}

func waitForContext(ctx context.Context, delay time.Duration) error {
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func cloneRequestForAttempt(request *http.Request) (*http.Request, error) {
	cloned := request.Clone(request.Context())
	if request.Body == nil || request.Body == http.NoBody {
		cloned.Body = http.NoBody
		return cloned, nil
	}
	body, err := request.GetBody()
	if err != nil {
		return nil, fmt.Errorf("paced provider request body clone failed: %w", err)
	}
	cloned.Body = body
	return cloned, nil
}

func isTransientHTTPStatus(status int) bool {
	switch status {
	case http.StatusTooManyRequests, http.StatusBadGateway, http.StatusGatewayTimeout:
		return true
	default:
		return false
	}
}

type pacedHTTPProvider struct {
	provider.Provider
	transport *pacedRoundTripper
}

func (p *pacedHTTPProvider) ProviderDiagnostics() []ProviderDiagnostic {
	return p.transport.ProviderDiagnostics()
}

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
	ctx = context.WithValue(ctx, providerRequestContextKey{}, providerRequestMetadata{DomainID: p.domainID, Height: height})
	block, err := p.inner.LightBlock(ctx, height)
	var transient *TransientHTTPStatusError
	if errors.As(err, &transient) {
		// CometBFT v1.0.1 compares this sentinel by exact identity. Returning the
		// sentinel itself prevents a transient gateway limit from becoming a
		// removable provider hard fault.
		return nil, provider.ErrNoResponse
	}
	return block, err
}

func (p *ReadOnlyProvider) ProviderDiagnostics() []ProviderDiagnostic {
	source, ok := p.inner.(providerDiagnosticsSource)
	if !ok {
		return []ProviderDiagnostic{}
	}
	return source.ProviderDiagnostics()
}

func (p *ReadOnlyProvider) ReportEvidence(context.Context, types.Evidence) error {
	return fmt.Errorf("%w: %s", ErrEvidenceBroadcastDisabled, p.domainID)
}

type ProviderFactory func(gateway Gateway, chainID string, transportPolicy ProviderTransportPolicy) (provider.Provider, error)

func HTTPProviderFactory(gateway Gateway, chainID string, transportPolicy ProviderTransportPolicy) (provider.Provider, error) {
	httpClient, err := rpcjsonclient.DefaultHTTPClient(gateway.BaseURL)
	if err != nil {
		return nil, err
	}
	transport, err := newPacedRoundTripper(gateway.DomainID, transportPolicy, httpClient.Transport)
	if err != nil {
		return nil, err
	}
	httpClient.Transport = transport
	httpClient.Timeout = 5 * time.Second
	rpcClient, err := rpchttp.NewWithClient(gateway.BaseURL, httpClient)
	if err != nil {
		return nil, err
	}
	return &pacedHTTPProvider{Provider: httpprovider.NewWithClient(chainID, rpcClient), transport: transport}, nil
}
