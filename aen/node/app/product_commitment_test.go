package app

import (
	"context"
	"crypto/ed25519"
	"errors"
	"strings"
	"testing"

	abci "github.com/cometbft/cometbft/abci/types"
)

func TestProductCommitmentSourcePrimitiveIsCanonicalAndRuntimeDisabled(t *testing.T) {
	t.Parallel()
	pub, privateKey, err := ed25519.GenerateKey(nil)
	requireNoError(t, err)
	payload := ProductCommitmentPayload{
		OperationID:                    "product.aen.commitment",
		RequestDigestSHA256:            strings.Repeat("1", 64),
		ProviderSettlementDigestSHA256: strings.Repeat("2", 64),
		ArchiveReadbackDigestSHA256:    strings.Repeat("3", 64),
		PrivacyClass:                   ProductCommitmentPrivacyClass,
		NoPrincipalTransfer:            true,
	}
	payloadDigest, err := CanonicalProductCommitmentPayloadDigest(payload)
	requireNoError(t, err)

	signed, err := SignProductCommitmentMessage(ProductCommitmentMessage{
		TypeURL:               ProductCommitmentTypeURL,
		SchemaVersion:         ProductCommitmentSchemaVersion,
		ChainID:               CanonicalChainID,
		GenesisAppStateSHA256: GenesisAppStateDigestHex(testGenesis),
		EffectID:              "aen-product-source-only-001",
		PayloadDigestSHA256:   payloadDigest,
		Payload:               payload,
	}, privateKey)
	requireNoError(t, err)
	encoded, err := EncodeProductCommitmentTx(signed)
	requireNoError(t, err)
	parsed, err := ParseProductCommitmentTx(encoded)
	requireNoError(t, err)
	requireNoError(t, VerifyProductCommitmentSignature(parsed, pub))

	if ProductCommitmentRuntimeEnabled || ProductCommitmentCapability() != ProductCommitmentRuntimeDisposition {
		t.Fatal("product commitment source primitive must stay runtime disabled")
	}

	// The installed D1A application admits only the one-shot canary; proving
	// rejection here prevents the source builder from becoming a stealth route.
	application := newCanaryTestApplication(t, pub)
	check, err := application.CheckTx(context.Background(), &abci.CheckTxRequest{Tx: encoded})
	requireNoError(t, err)
	if check.Code != CodeTransactionsDisabled {
		t.Fatalf("product commitment CheckTx code = %d, want %d", check.Code, CodeTransactionsDisabled)
	}
}

func TestProductCommitmentRejectsPrivateOrCanaryShapedInput(t *testing.T) {
	t.Parallel()
	base := ProductCommitmentPayload{
		OperationID:                    "product.aen.commitment",
		RequestDigestSHA256:            strings.Repeat("1", 64),
		ProviderSettlementDigestSHA256: strings.Repeat("2", 64),
		ArchiveReadbackDigestSHA256:    strings.Repeat("3", 64),
		PrivacyClass:                   ProductCommitmentPrivacyClass,
		NoPrincipalTransfer:            true,
	}
	for _, mutation := range []struct {
		name  string
		apply func(*ProductCommitmentPayload)
	}{
		{"principal disallowed", func(p *ProductCommitmentPayload) { p.NoPrincipalTransfer = false }},
		{"privacy class disallowed", func(p *ProductCommitmentPayload) { p.PrivacyClass = "RAW_PROVIDER_CONTENT" }},
		{"private field cannot parse", func(p *ProductCommitmentPayload) { p.OperationID = "product.private content" }},
	} {
		t.Run(mutation.name, func(t *testing.T) {
			payload := base
			mutation.apply(&payload)
			if _, err := CanonicalProductCommitmentPayloadDigest(payload); !errors.Is(err, ErrProductCommitmentMalformed) {
				t.Fatalf("payload error = %v, want ErrProductCommitmentMalformed", err)
			}
		})
	}

	// Product and canary effect namespaces are intentionally non-interchangeable.
	payloadDigest, err := CanonicalProductCommitmentPayloadDigest(base)
	requireNoError(t, err)
	_, err = CanonicalProductCommitmentSignBytes(ProductCommitmentMessage{
		TypeURL:               ProductCommitmentTypeURL,
		SchemaVersion:         ProductCommitmentSchemaVersion,
		ChainID:               CanonicalChainID,
		GenesisAppStateSHA256: GenesisAppStateDigestHex(testGenesis),
		EffectID:              "aen-canary-never-product",
		PayloadDigestSHA256:   payloadDigest,
		Payload:               base,
	})
	if !errors.Is(err, ErrProductCommitmentMalformed) {
		t.Fatalf("canary effect ID error = %v, want ErrProductCommitmentMalformed", err)
	}
}
