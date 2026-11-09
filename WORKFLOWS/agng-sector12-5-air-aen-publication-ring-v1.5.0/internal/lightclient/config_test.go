package lightclient

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestPolicyRequiresExactSequentialTrustAndGatewayRoster(t *testing.T) {
	policy := validPolicy()
	if err := ValidatePolicy(policy, false); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name   string
		mutate func(*Policy)
	}{
		{"skipping mode", func(p *Policy) { p.Verification.Mode = "SKIPPING" }},
		{"wrong trust", func(p *Policy) { p.Verification.TrustingPeriodSeconds = 1209600 }},
		{"unpaced transport", func(p *Policy) { p.ProviderTransport.MaxRequestsPerSecond = 10 }},
		{"parallel transport", func(p *Policy) { p.ProviderTransport.MaxInFlight = 2 }},
		{"wrong transient status", func(p *Policy) { p.ProviderTransport.TransientHTTPStatuses[0] = 500 }},
		{"unbounded retry shape", func(p *Policy) { p.ProviderTransport.MaxAttempts = 4 }},
		{"one witness", func(p *Policy) { p.Gateways = p.Gateways[:2] }},
		{"duplicate role", func(p *Policy) { p.Gateways[1].Role = "primary" }},
		{"wrong domain", func(p *Policy) { p.Gateways[2].DomainID = "other" }},
		{"broadcast enabled", func(p *Policy) { p.Gateways[0].BroadcastAllowed = true }},
		{"transaction ingress", func(p *Policy) { p.TransactionIngress.Enabled = true }},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			candidate := validPolicy()
			test.mutate(&candidate)
			if ValidatePolicy(candidate, false) == nil {
				t.Fatal("expected fail-closed policy rejection")
			}
		})
	}
}

func TestEndpointNormalizationAndStrictHTTPS(t *testing.T) {
	left, err := NormalizeEndpoint("https://EXAMPLE.com:443/rpc/")
	if err != nil || left != "https://example.com/rpc" {
		t.Fatalf("normalization = %q, %v", left, err)
	}
	policy := validPolicy()
	policy.Gateways[1].BaseURL = "https://LOCAL.example:443/rpc/"
	if err := ValidatePolicy(policy, false); err == nil || !strings.Contains(err.Error(), "distinct") {
		t.Fatalf("duplicate normalized URL was not rejected: %v", err)
	}
	for _, raw := range []string{"http://example.com", "https://user@example.com", "https://example.com?q=1", "https://example.com/#x"} {
		if _, err := NormalizeEndpoint(raw); err == nil {
			t.Fatalf("unsafe endpoint accepted: %s", raw)
		}
	}
}

func TestRequestRejectsCallerProofBooleanAndTrailingJSON(t *testing.T) {
	input := `{"schemaVersion":"1.0","documentClass":"SECTOR12_5_COMPLETE_LIGHT_CLIENT_REQUEST","cryptographicallyVerified":true}`
	if _, err := DecodeStrict[VerifyRequest](bytes.NewBufferString(input)); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("caller proof boolean was not rejected: %v", err)
	}
	if _, err := DecodeStrict[VerifyRequest](bytes.NewBufferString(`{} {}`)); err == nil {
		t.Fatal("trailing JSON was not rejected")
	}
}

func TestCheckpointExpiryBoundaryAndBinding(t *testing.T) {
	start := time.Date(2026, 9, 11, 0, 0, 0, 0, time.UTC)
	policy := validPolicy()
	blocks := testBlocks(policy.Chain.ChainID, start)
	request := validRequest(policy, blocks, start)
	request.NowUTC = start.Add(86400*time.Second - time.Nanosecond).Format(time.RFC3339Nano)
	if _, _, err := ValidateRequest(policy, request, request.PolicySHA256); err != nil {
		t.Fatalf("inside trust period rejected: %v", err)
	}
	request.NowUTC = start.Add(86400 * time.Second).Format(time.RFC3339Nano)
	if _, _, err := ValidateRequest(policy, request, request.PolicySHA256); err == nil || !strings.Contains(err.Error(), "expired") {
		t.Fatalf("exact expiration boundary accepted: %v", err)
	}
	request = validRequest(policy, blocks, start)
	request.Chain.ChainID = "wrong-chain"
	if _, _, err := ValidateRequest(policy, request, request.PolicySHA256); err == nil {
		t.Fatal("wrong chain accepted")
	}
	request = validRequest(policy, blocks, start)
	request.Chain.GenesisSHA256 = strings.Repeat("f", 64)
	if _, _, err := ValidateRequest(policy, request, request.PolicySHA256); err == nil {
		t.Fatal("wrong genesis accepted")
	}
	for _, invalidBudget := range []int64{MinProcessBudgetMilliseconds - 1, MaxProcessBudgetMilliseconds + 1} {
		request = validRequest(policy, blocks, start)
		request.ProcessBudgetMilliseconds = invalidBudget
		if _, _, err := ValidateRequest(policy, request, request.PolicySHA256); err == nil || !strings.Contains(err.Error(), "process budget") {
			t.Fatalf("invalid process budget %d accepted: %v", invalidBudget, err)
		}
	}
}
