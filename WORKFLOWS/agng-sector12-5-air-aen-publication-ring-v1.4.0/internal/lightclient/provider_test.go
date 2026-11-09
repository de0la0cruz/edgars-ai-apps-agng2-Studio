package lightclient

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/cometbft/cometbft/light/provider"
	"github.com/cometbft/cometbft/types"
)

func validProviderTransportPolicy() ProviderTransportPolicy {
	return ProviderTransportPolicy{
		MaxRequestsPerSecond:  ProviderMaxRequestsPerSecond,
		MaxInFlight:           ProviderMaxInFlight,
		TransientHTTPStatuses: []int{429, 502, 504},
		MaxAttempts:           ProviderMaxAttempts,
		BackoffMilliseconds:   []int{125, 250},
	}
}

type fakePaceClock struct {
	mu      sync.Mutex
	current time.Time
	waits   []time.Duration
}

func (clock *fakePaceClock) now() time.Time {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	return clock.current
}

func (clock *fakePaceClock) wait(ctx context.Context, delay time.Duration) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}
	clock.mu.Lock()
	defer clock.mu.Unlock()
	clock.waits = append(clock.waits, delay)
	clock.current = clock.current.Add(delay)
	return nil
}

type statusSequenceTransport struct {
	mu        sync.Mutex
	statuses  []int
	calls     int
	starts    []time.Time
	clock     *fakePaceClock
	active    int
	maxActive int
}

func (transport *statusSequenceTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.Body != nil {
		_ = request.Body.Close()
	}
	transport.mu.Lock()
	transport.active++
	if transport.active > transport.maxActive {
		transport.maxActive = transport.active
	}
	status := http.StatusOK
	if transport.calls < len(transport.statuses) {
		status = transport.statuses[transport.calls]
	}
	transport.calls++
	if transport.clock != nil {
		transport.starts = append(transport.starts, transport.clock.now())
	}
	transport.active--
	transport.mu.Unlock()
	return &http.Response{
		StatusCode: status,
		Status:     http.StatusText(status),
		Header:     make(http.Header),
		Body:       io.NopCloser(bytes.NewBufferString(`{}`)),
		Request:    request,
	}, nil
}

type staticErrorProvider struct {
	err error
}

func (candidate *staticErrorProvider) ChainID() string { return ExpectedChainID }

func (candidate *staticErrorProvider) LightBlock(context.Context, int64) (*types.LightBlock, error) {
	return nil, candidate.err
}

func (candidate *staticErrorProvider) ReportEvidence(context.Context, types.Evidence) error {
	return nil
}

func providerHTTPRequest(t *testing.T, domainID string, height int64) *http.Request {
	t.Helper()
	ctx := context.WithValue(context.Background(), providerRequestContextKey{}, providerRequestMetadata{DomainID: domainID, Height: height})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://gateway.example", bytes.NewBufferString(`{"jsonrpc":"2.0"}`))
	if err != nil {
		t.Fatal(err)
	}
	return request
}

func newTestPacedTransport(t *testing.T, base http.RoundTripper, clock *fakePaceClock) *pacedRoundTripper {
	t.Helper()
	transport, err := newPacedRoundTripperWithClock("local", validProviderTransportPolicy(), base, clock.now, clock.wait)
	if err != nil {
		t.Fatal(err)
	}
	return transport
}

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

func TestPacedTransport429ThenRecoveryIsRecordedWithoutHardFault(t *testing.T) {
	clock := &fakePaceClock{current: time.Date(2026, 9, 11, 22, 0, 0, 0, time.UTC)}
	base := &statusSequenceTransport{statuses: []int{http.StatusTooManyRequests, http.StatusOK}, clock: clock}
	transport := newTestPacedTransport(t, base, clock)
	response, err := transport.RoundTrip(providerHTTPRequest(t, "local", 60227))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || base.calls != 2 {
		t.Fatalf("recovery response=%d calls=%d", response.StatusCode, base.calls)
	}
	diagnostics := transport.ProviderDiagnostics()
	if len(diagnostics) != 1 || diagnostics[0] != (ProviderDiagnostic{DomainID: "local", Height: 60227, HTTPStatus: 429, AttemptCount: 1, RetryExhausted: false}) {
		t.Fatalf("unexpected recovery diagnostics: %+v", diagnostics)
	}
}

func TestSustainedTransientStatusesFailClosedAsExactNoResponse(t *testing.T) {
	clock := &fakePaceClock{current: time.Date(2026, 9, 11, 22, 0, 0, 0, time.UTC)}
	base := &statusSequenceTransport{statuses: []int{429, 502, 504}, clock: clock}
	transport := newTestPacedTransport(t, base, clock)
	_, err := transport.RoundTrip(providerHTTPRequest(t, "local", 60227))
	var exhausted *TransientHTTPStatusError
	if !errors.As(err, &exhausted) || !errors.Is(err, provider.ErrNoResponse) {
		t.Fatalf("transient exhaustion was not typed: %T %v", err, err)
	}
	diagnostics := transport.ProviderDiagnostics()
	if len(diagnostics) != 3 || !diagnostics[2].RetryExhausted || diagnostics[2].AttemptCount != 3 || diagnostics[2].HTTPStatus != 504 {
		t.Fatalf("unexpected exhaustion diagnostics: %+v", diagnostics)
	}
	wrapper, wrapErr := NewReadOnlyProvider("local", &staticErrorProvider{err: err})
	if wrapErr != nil {
		t.Fatal(wrapErr)
	}
	if _, mapped := wrapper.LightBlock(context.Background(), 60227); mapped != provider.ErrNoResponse {
		t.Fatalf("CometBFT requires exact non-evicting sentinel, got %T %v", mapped, mapped)
	}
}

func TestInvalidLightBlockRemainsHardFailure(t *testing.T) {
	bad := provider.ErrBadLightBlock{Reason: errors.New("invalid commit")}
	wrapper, err := NewReadOnlyProvider("local", &staticErrorProvider{err: bad})
	if err != nil {
		t.Fatal(err)
	}
	_, measured := wrapper.LightBlock(context.Background(), 7)
	var preserved provider.ErrBadLightBlock
	if !errors.As(measured, &preserved) || errors.Is(measured, provider.ErrNoResponse) {
		t.Fatalf("invalid block was softened: %T %v", measured, measured)
	}
}

func TestSequentialFortyOneGatewayRequestsStayAtOrBelowEightPerSecond(t *testing.T) {
	clock := &fakePaceClock{current: time.Date(2026, 9, 11, 22, 0, 0, 0, time.UTC)}
	base := &statusSequenceTransport{clock: clock}
	transport := newTestPacedTransport(t, base, clock)
	for index := 0; index < 41; index++ {
		response, err := transport.RoundTrip(providerHTTPRequest(t, "local", int64(index+1)))
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
	}
	minimumInterval := time.Second / ProviderMaxRequestsPerSecond
	for index := 1; index < len(base.starts); index++ {
		if delta := base.starts[index].Sub(base.starts[index-1]); delta < minimumInterval {
			t.Fatalf("request %d started after %s, below %s", index+1, delta, minimumInterval)
		}
	}
	if span := base.starts[len(base.starts)-1].Sub(base.starts[0]); span < 5*time.Second {
		t.Fatalf("41 requests completed in an unpaced start span: %s", span)
	}
	if base.maxActive != 1 || len(transport.ProviderDiagnostics()) != 0 {
		t.Fatalf("sequential pacing state invalid: maxActive=%d diagnostics=%+v", base.maxActive, transport.ProviderDiagnostics())
	}
}

type blockingRoundTripper struct {
	mu        sync.Mutex
	active    int
	maxActive int
	entered   chan struct{}
	release   chan struct{}
}

func (transport *blockingRoundTripper) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.Body != nil {
		_ = request.Body.Close()
	}
	transport.mu.Lock()
	transport.active++
	if transport.active > transport.maxActive {
		transport.maxActive = transport.active
	}
	transport.mu.Unlock()
	transport.entered <- struct{}{}
	<-transport.release
	transport.mu.Lock()
	transport.active--
	transport.mu.Unlock()
	return &http.Response{StatusCode: 200, Status: "OK", Header: make(http.Header), Body: io.NopCloser(bytes.NewBufferString(`{}`)), Request: request}, nil
}

func TestPacedTransportAllowsOnlyOneInFlightRequestPerGateway(t *testing.T) {
	clock := &fakePaceClock{current: time.Date(2026, 9, 11, 22, 0, 0, 0, time.UTC)}
	base := &blockingRoundTripper{entered: make(chan struct{}, 2), release: make(chan struct{}, 2)}
	transport := newTestPacedTransport(t, base, clock)
	firstRequest := providerHTTPRequest(t, "local", 1)
	secondRequest := providerHTTPRequest(t, "local", 2)
	results := make(chan error, 2)
	go func() {
		response, err := transport.RoundTrip(firstRequest)
		if response != nil {
			_ = response.Body.Close()
		}
		results <- err
	}()
	<-base.entered
	go func() {
		response, err := transport.RoundTrip(secondRequest)
		if response != nil {
			_ = response.Body.Close()
		}
		results <- err
	}()
	select {
	case <-base.entered:
		t.Fatal("second request entered delegate while first remained in flight")
	case <-time.After(25 * time.Millisecond):
	}
	base.release <- struct{}{}
	<-base.entered
	base.release <- struct{}{}
	for count := 0; count < 2; count++ {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if base.maxActive != 1 {
		t.Fatalf("maximum in-flight requests = %d", base.maxActive)
	}
}
