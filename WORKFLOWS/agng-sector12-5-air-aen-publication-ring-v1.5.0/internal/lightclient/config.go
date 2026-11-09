package lightclient

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	TrustingPeriodSeconds        = int64(86400)
	ExpectedChainID              = "agng-aen-value-1"
	ProviderMaxRequestsPerSecond = 8
	ProviderMaxInFlight          = 1
	ProviderMaxAttempts          = 3
	MinProcessBudgetMilliseconds = int64(100)
	MaxProcessBudgetMilliseconds = int64(60000)
	MaxSafeJSONInteger           = int64(9007199254740991)
)

var lowerSHA256 = regexp.MustCompile(`^[0-9a-f]{64}$`)

type ChainIdentity struct {
	ChainID       string `json:"chainId"`
	GenesisSHA256 string `json:"genesisSha256"`
}

type VerificationPolicy struct {
	Mode                       string `json:"mode"`
	TrustingPeriodSeconds      int64  `json:"trustingPeriodSeconds"`
	MaxClockDriftSeconds       int64  `json:"maxClockDriftSeconds"`
	PrimaryRequired            int    `json:"primaryRequired"`
	WitnessesRequired          int    `json:"witnessesRequired"`
	FailClosedOnExpiry         bool   `json:"failClosedOnExpiry"`
	FailClosedOnDisagreement   bool   `json:"failClosedOnDisagreement"`
	FailClosedOnFewerWitnesses bool   `json:"failClosedOnFewerWitnesses"`
	DenyDestructiveReset       bool   `json:"denyDestructiveReset"`
}

type ProviderTransportPolicy struct {
	MaxRequestsPerSecond  int   `json:"maxRequestsPerSecond"`
	MaxInFlight           int   `json:"maxInFlight"`
	TransientHTTPStatuses []int `json:"transientHttpStatuses"`
	MaxAttempts           int   `json:"maxAttempts"`
	BackoffMilliseconds   []int `json:"backoffMilliseconds"`
}

type Gateway struct {
	DomainID         string `json:"domainId"`
	Role             string `json:"role"`
	BaseURL          string `json:"baseUrl"`
	Public           bool   `json:"public"`
	ReadOnly         bool   `json:"readOnly"`
	BroadcastAllowed bool   `json:"broadcastAllowed"`
}

type TransactionIngress struct {
	SeparateFromReadGateways bool `json:"separateFromReadGateways"`
	Public                   bool `json:"public"`
	Enabled                  bool `json:"enabled"`
}

type StorePolicy struct {
	Private                    bool `json:"private"`
	NamespaceByChainAndGenesis bool `json:"namespaceByChainAndGenesis"`
}

type ProofBoundary struct {
	CompleteLightClient    bool `json:"completeLightClient"`
	ProductInclusionProven bool `json:"productInclusionProven"`
	Gate4Pass              bool `json:"gate4Pass"`
	Green                  bool `json:"green"`
	Live                   bool `json:"live"`
}

type Policy struct {
	SchemaVersion      string                  `json:"schemaVersion"`
	DocumentClass      string                  `json:"documentClass"`
	Status             string                  `json:"status"`
	Enabled            bool                    `json:"enabled"`
	Chain              ChainIdentity           `json:"chain"`
	Verification       VerificationPolicy      `json:"verification"`
	ProviderTransport  ProviderTransportPolicy `json:"providerTransport"`
	Gateways           []Gateway               `json:"gateways"`
	TransactionIngress TransactionIngress      `json:"transactionIngress"`
	Store              StorePolicy             `json:"store"`
	Proof              ProofBoundary           `json:"proof"`
}

type TrustedCheckpoint struct {
	Height                       int64  `json:"height"`
	BlockHash                    string `json:"blockHash"`
	AcceptedAtUTC                string `json:"acceptedAtUtc"`
	OwnerAcceptanceReceiptSHA256 string `json:"ownerAcceptanceReceiptSha256"`
}

type VerifyRequest struct {
	SchemaVersion             string            `json:"schemaVersion"`
	DocumentClass             string            `json:"documentClass"`
	AdapterNonce              string            `json:"adapterNonce"`
	AdapterInputSHA256        string            `json:"adapterInputSha256"`
	PolicySHA256              string            `json:"policySha256"`
	Chain                     ChainIdentity     `json:"chain"`
	Checkpoint                TrustedCheckpoint `json:"checkpoint"`
	TargetHeight              int64             `json:"targetHeight"`
	NowUTC                    string            `json:"nowUtc"`
	StoreDirectory            string            `json:"storeDirectory"`
	ProcessBudgetMilliseconds int64             `json:"processBudgetMilliseconds"`
}

func DecodeStrict[T any](r io.Reader) (T, error) {
	var value T
	decoder := json.NewDecoder(r)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return value, err
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err == nil {
			return value, errors.New("trailing JSON value forbidden")
		}
		return value, err
	}
	return value, nil
}

func ValidatePolicy(policy Policy, allowUnbound bool) error {
	if policy.SchemaVersion != "1.0" || policy.DocumentClass != "SECTOR12_5_COMPLETE_LIGHT_CLIENT_POLICY" {
		return errors.New("policy identity mismatch")
	}
	if policy.Chain.ChainID != ExpectedChainID || !lowerSHA256.MatchString(policy.Chain.GenesisSHA256) {
		return errors.New("policy chain identity invalid")
	}
	if policy.Enabled {
		if policy.Status != "OWNER_BOUND_COMPLETE_LIGHT_CLIENT_POLICY" {
			return errors.New("enabled policy is not Owner-bound")
		}
		if policy.Chain.GenesisSHA256 == strings.Repeat("0", 64) {
			return errors.New("enabled policy cannot use unbound genesis digest")
		}
	} else if !allowUnbound || policy.Status != "SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND" {
		return errors.New("light-client policy is not enabled")
	}
	v := policy.Verification
	if v.Mode != "SEQUENTIAL" || v.TrustingPeriodSeconds != TrustingPeriodSeconds || v.MaxClockDriftSeconds < 0 || v.PrimaryRequired != 1 || v.WitnessesRequired != 2 {
		return errors.New("light-client verification policy mismatch")
	}
	if !v.FailClosedOnExpiry || !v.FailClosedOnDisagreement || !v.FailClosedOnFewerWitnesses || !v.DenyDestructiveReset {
		return errors.New("light-client fail-closed policy incomplete")
	}
	if err := ValidateProviderTransportPolicy(policy.ProviderTransport); err != nil {
		return err
	}
	if err := validateGateways(policy.Gateways); err != nil {
		return err
	}
	if !policy.TransactionIngress.SeparateFromReadGateways || policy.TransactionIngress.Public || policy.TransactionIngress.Enabled {
		return errors.New("transaction ingress must be separate, private, and disabled")
	}
	if !policy.Store.Private || !policy.Store.NamespaceByChainAndGenesis {
		return errors.New("trusted store must be private and chain/genesis namespaced")
	}
	if policy.Proof.CompleteLightClient || policy.Proof.ProductInclusionProven || policy.Proof.Gate4Pass || policy.Proof.Green || policy.Proof.Live {
		return errors.New("policy cannot predeclare proof or live state")
	}
	return nil
}

func ValidateProviderTransportPolicy(policy ProviderTransportPolicy) error {
	if policy.MaxRequestsPerSecond != ProviderMaxRequestsPerSecond || policy.MaxInFlight != ProviderMaxInFlight || policy.MaxAttempts != ProviderMaxAttempts {
		return errors.New("provider transport pace or retry bounds mismatch")
	}
	expectedStatuses := []int{429, 502, 504}
	if len(policy.TransientHTTPStatuses) != len(expectedStatuses) {
		return errors.New("provider transient HTTP status set mismatch")
	}
	for index, expected := range expectedStatuses {
		if policy.TransientHTTPStatuses[index] != expected {
			return errors.New("provider transient HTTP status set mismatch")
		}
	}
	expectedBackoff := []int{125, 250}
	if len(policy.BackoffMilliseconds) != len(expectedBackoff) {
		return errors.New("provider transient backoff mismatch")
	}
	for index, expected := range expectedBackoff {
		if policy.BackoffMilliseconds[index] != expected {
			return errors.New("provider transient backoff mismatch")
		}
	}
	return nil
}

func validateGateways(gateways []Gateway) error {
	if len(gateways) != 3 {
		return errors.New("exactly three gateways required")
	}
	domains := make([]string, 0, 3)
	urls := map[string]struct{}{}
	primaries, witnesses := 0, 0
	for i, gateway := range gateways {
		domains = append(domains, gateway.DomainID)
		switch gateway.Role {
		case "primary":
			primaries++
		case "witness":
			witnesses++
		default:
			return fmt.Errorf("gateway %d role invalid", i)
		}
		normalized, err := NormalizeEndpoint(gateway.BaseURL)
		if err != nil {
			return fmt.Errorf("gateway %d: %w", i, err)
		}
		if _, exists := urls[normalized]; exists {
			return errors.New("gateway endpoint URLs must be distinct after normalization")
		}
		urls[normalized] = struct{}{}
		if !gateway.Public || !gateway.ReadOnly || gateway.BroadcastAllowed {
			return errors.New("public gateways must be read-only and broadcast-disabled")
		}
	}
	sort.Strings(domains)
	if strings.Join(domains, ",") != "air,linode-chicago,local" {
		return errors.New("gateway domains must be exactly air, linode-chicago, local")
	}
	if primaries != 1 || witnesses != 2 {
		return errors.New("one primary and exactly two witnesses required")
	}
	return nil
}

func NormalizeEndpoint(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", errors.New("gateway URL invalid")
	}
	if strings.ToLower(u.Scheme) != "https" {
		return "", errors.New("gateway URL must use HTTPS")
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("gateway URL userinfo, query, and fragment are forbidden")
	}
	hostname := strings.ToLower(u.Hostname())
	if hostname == "" {
		return "", errors.New("gateway hostname missing")
	}
	port := u.Port()
	if port == "443" {
		port = ""
	}
	u.Scheme = "https"
	u.Host = hostname
	if port != "" {
		u.Host = net.JoinHostPort(hostname, port)
	}
	cleaned := path.Clean("/" + strings.TrimPrefix(u.EscapedPath(), "/"))
	if cleaned == "/" {
		cleaned = ""
	}
	u.Path = cleaned
	u.RawPath = ""
	return u.String(), nil
}

func ValidateRequest(policy Policy, request VerifyRequest, policySHA256 string) (time.Time, time.Time, error) {
	if err := ValidatePolicy(policy, false); err != nil {
		return time.Time{}, time.Time{}, err
	}
	if request.SchemaVersion != "1.0" || request.DocumentClass != "SECTOR12_5_COMPLETE_LIGHT_CLIENT_REQUEST" {
		return time.Time{}, time.Time{}, errors.New("request identity mismatch")
	}
	if !lowerSHA256.MatchString(request.AdapterNonce) || !lowerSHA256.MatchString(request.AdapterInputSHA256) {
		return time.Time{}, time.Time{}, errors.New("adapter nonce and input digest must be lowercase SHA-256 values")
	}
	if !lowerSHA256.MatchString(policySHA256) || request.PolicySHA256 != policySHA256 {
		return time.Time{}, time.Time{}, errors.New("request policy digest mismatch")
	}
	if request.Chain != policy.Chain {
		return time.Time{}, time.Time{}, errors.New("request chain or genesis does not match policy")
	}
	if request.Checkpoint.Height < 1 || request.TargetHeight <= request.Checkpoint.Height {
		return time.Time{}, time.Time{}, errors.New("target height must follow trusted checkpoint")
	}
	if request.TargetHeight > MaxSafeJSONInteger {
		return time.Time{}, time.Time{}, errors.New("target height exceeds the safe JSON integer boundary")
	}
	if request.ProcessBudgetMilliseconds < MinProcessBudgetMilliseconds || request.ProcessBudgetMilliseconds > MaxProcessBudgetMilliseconds {
		return time.Time{}, time.Time{}, errors.New("process budget must be between 100 and 60000 milliseconds")
	}
	if !lowerSHA256.MatchString(request.Checkpoint.BlockHash) {
		return time.Time{}, time.Time{}, fmt.Errorf("trusted checkpoint block hash invalid: got %d hex characters", len(request.Checkpoint.BlockHash))
	}
	if !lowerSHA256.MatchString(request.Checkpoint.OwnerAcceptanceReceiptSHA256) {
		return time.Time{}, time.Time{}, fmt.Errorf("Owner acceptance receipt digest invalid: got %d hex characters", len(request.Checkpoint.OwnerAcceptanceReceiptSHA256))
	}
	if !filepath.IsAbs(request.StoreDirectory) {
		return time.Time{}, time.Time{}, errors.New("trusted store directory must be absolute")
	}
	now, err := parseUTC(request.NowUTC)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("nowUtc: %w", err)
	}
	accepted, err := parseUTC(request.Checkpoint.AcceptedAtUTC)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("acceptedAtUtc: %w", err)
	}
	if accepted.After(now) {
		return time.Time{}, time.Time{}, errors.New("trusted checkpoint acceptance is in the future")
	}
	if now.Sub(accepted) >= time.Duration(TrustingPeriodSeconds)*time.Second {
		return time.Time{}, time.Time{}, errors.New("trusted checkpoint expired")
	}
	return now, accepted, nil
}

func parseUTC(value string) (time.Time, error) {
	if !strings.HasSuffix(value, "Z") {
		return time.Time{}, errors.New("timestamp must be UTC Z form")
	}
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Time{}, err
	}
	return parsed, nil
}
