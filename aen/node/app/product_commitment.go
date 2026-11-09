package app

// This file defines a source-only product-commitment transaction primitive.
// The running D1A application deliberately does not admit it: its currently
// deployed state machine remains canary-only until a separately fenced,
// rehearsed application upgrade and an exact Owner-controlled product effect.

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode"
)

const (
	// ProductCommitmentTypeURL is distinct from the permanently closed D1A
	// canary type. It carries only privacy-approved receipt digests.
	ProductCommitmentTypeURL = "agng.aen.product.v1.MsgRecordProductCommitment"
	// ProductCommitmentSchemaVersion freezes the source contract for a later
	// product-capable application version; it is not an activation switch.
	ProductCommitmentSchemaVersion = "agng-aen-product-commitment-v1"
	ProductCommitmentSignDomain    = "agng/aen/product/commitment-sign/v1"
	ProductCommitmentPayloadDomain = "agng/aen/product/commitment-payload/v1"
	ProductCommitmentMaxTxBytes    = 2048
	ProductCommitmentMaxEffectID   = 96

	// ProductCommitmentPrivacyClass excludes prompt, provider output, archive
	// object key, signer material, and principal-bearing fields by construction.
	ProductCommitmentPrivacyClass = "SANITIZED_COMMITMENT_ONLY"
	// ProductCommitmentRuntimeDisposition is the only truthful current runtime
	// status. The builder below cannot make a product destination active.
	ProductCommitmentRuntimeDisposition = "AEN_PRODUCT_DESTINATION_NOT_CONFIGURED"
)

var (
	ErrProductCommitmentMalformed    = errors.New("AEN product commitment is malformed")
	ErrProductCommitmentUnauthorized = errors.New("AEN product commitment signature is unauthorized")
)

// ProductCommitmentRuntimeEnabled is intentionally immutable in this source
// line. Any future enablement needs an application upgrade, current custody,
// distinct product authority, and the exact runtime gates outside this package.
const ProductCommitmentRuntimeEnabled = false

// ProductCommitmentPayload contains only fixed-format digest commitments. It
// intentionally has no field for private content, a raw provider response,
// archive location, principal, fee, or a signed transaction.
type ProductCommitmentPayload struct {
	OperationID                    string `json:"operationId"`
	RequestDigestSHA256            string `json:"requestDigestSha256"`
	ProviderSettlementDigestSHA256 string `json:"providerSettlementDigestSha256"`
	ArchiveReadbackDigestSHA256    string `json:"archiveReadbackDigestSha256"`
	PrivacyClass                   string `json:"privacyClass"`
	NoPrincipalTransfer            bool   `json:"noPrincipalTransfer"`
}

// ProductCommitmentMessage is a distinct, versioned, no-principal product
// commitment. It is parseable and signable for isolated source tests only;
// Application.CheckTx continues to reject it on the current D1A runtime.
type ProductCommitmentMessage struct {
	TypeURL                string                   `json:"typeUrl"`
	SchemaVersion          string                   `json:"schemaVersion"`
	ChainID                string                   `json:"chainId"`
	GenesisAppStateSHA256  string                   `json:"genesisAppStateSha256"`
	EffectID               string                   `json:"effectId"`
	PayloadDigestSHA256    string                   `json:"payloadDigestSha256"`
	Payload                ProductCommitmentPayload `json:"payload"`
	SignerPublicKeyEd25519 string                   `json:"signerPublicKeyEd25519"`
	SignatureEd25519       string                   `json:"signatureEd25519"`
}

type productCommitmentMessageWire struct {
	TypeURL                string                   `json:"typeUrl"`
	SchemaVersion          string                   `json:"schemaVersion"`
	ChainID                string                   `json:"chainId"`
	GenesisAppStateSHA256  string                   `json:"genesisAppStateSha256"`
	EffectID               string                   `json:"effectId"`
	PayloadDigestSHA256    string                   `json:"payloadDigestSha256"`
	Payload                ProductCommitmentPayload `json:"payload"`
	SignerPublicKeyEd25519 string                   `json:"signerPublicKeyEd25519"`
	SignatureEd25519       string                   `json:"signatureEd25519"`
}

// ProductCommitmentCapability exposes the fail-closed source boundary to
// adapters without suggesting that any transaction route is active.
func ProductCommitmentCapability() string {
	if ProductCommitmentRuntimeEnabled {
		return "UNREACHABLE_INVALID_SOURCE_STATE"
	}
	return ProductCommitmentRuntimeDisposition
}

// CanonicalProductCommitmentPayloadDigest returns the domain-separated digest
// for the four sanitized commitments and fixed privacy/no-principal fields.
func CanonicalProductCommitmentPayloadDigest(payload ProductCommitmentPayload) (string, error) {
	if err := validateProductCommitmentPayload(payload); err != nil {
		return "", err
	}
	digest := framedHash(
		ProductCommitmentPayloadDomain,
		[]byte(payload.OperationID),
		[]byte(payload.RequestDigestSHA256),
		[]byte(payload.ProviderSettlementDigestSHA256),
		[]byte(payload.ArchiveReadbackDigestSHA256),
		[]byte(payload.PrivacyClass),
		[]byte("true"),
	)
	return hex.EncodeToString(digest), nil
}

// CanonicalProductCommitmentSignBytes returns the exact domain-separated
// signature preimage. Signer and signature are deliberately excluded.
func CanonicalProductCommitmentSignBytes(msg ProductCommitmentMessage) ([]byte, error) {
	if err := validateProductCommitmentUnsignedFields(msg); err != nil {
		return nil, err
	}
	return framedHash(
		ProductCommitmentSignDomain,
		[]byte(msg.TypeURL),
		[]byte(msg.SchemaVersion),
		[]byte(msg.ChainID),
		[]byte(msg.GenesisAppStateSHA256),
		[]byte(msg.EffectID),
		[]byte(msg.PayloadDigestSHA256),
		[]byte(msg.Payload.OperationID),
		[]byte(msg.Payload.RequestDigestSHA256),
		[]byte(msg.Payload.ProviderSettlementDigestSHA256),
		[]byte(msg.Payload.ArchiveReadbackDigestSHA256),
		[]byte(msg.Payload.PrivacyClass),
		[]byte("true"),
	), nil
}

// EncodeProductCommitmentTx emits canonical one-line JSON for a fully signed
// message. It does not transmit, enqueue, or activate the message.
func EncodeProductCommitmentTx(msg ProductCommitmentMessage) ([]byte, error) {
	if err := validateProductCommitmentMessage(msg); err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(msg)
	if err != nil {
		return nil, fmt.Errorf("%w: marshal product commitment: %v", ErrProductCommitmentMalformed, err)
	}
	if len(encoded) > ProductCommitmentMaxTxBytes {
		return nil, fmt.Errorf("%w: encoded product commitment exceeds %d bytes", ErrProductCommitmentMalformed, ProductCommitmentMaxTxBytes)
	}
	return encoded, nil
}

// ParseProductCommitmentTx accepts only exact canonical JSON and rejects
// duplicate, unknown, trailing, or private-content-shaped fields.
func ParseProductCommitmentTx(tx []byte) (ProductCommitmentMessage, error) {
	if len(tx) == 0 || len(tx) > ProductCommitmentMaxTxBytes {
		return ProductCommitmentMessage{}, fmt.Errorf("%w: invalid transaction length", ErrProductCommitmentMalformed)
	}
	if err := rejectDuplicateJSONKeys(tx); err != nil {
		return ProductCommitmentMessage{}, fmt.Errorf("%w: duplicate product commitment field", ErrProductCommitmentMalformed)
	}
	decoder := json.NewDecoder(bytes.NewReader(tx))
	decoder.DisallowUnknownFields()
	var wire productCommitmentMessageWire
	if err := decoder.Decode(&wire); err != nil {
		return ProductCommitmentMessage{}, fmt.Errorf("%w: decode product commitment: %v", ErrProductCommitmentMalformed, err)
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return ProductCommitmentMessage{}, fmt.Errorf("%w: trailing product commitment content", ErrProductCommitmentMalformed)
	}
	msg := ProductCommitmentMessage(wire)
	if err := validateProductCommitmentMessage(msg); err != nil {
		return ProductCommitmentMessage{}, err
	}
	canonical, err := json.Marshal(msg)
	if err != nil || !bytes.Equal(tx, canonical) {
		return ProductCommitmentMessage{}, fmt.Errorf("%w: product commitment encoding is noncanonical", ErrProductCommitmentMalformed)
	}
	return msg, nil
}

// VerifyProductCommitmentSignature verifies an application product authority
// public key. It never accepts a consensus or D1A-canary signer by inference.
func VerifyProductCommitmentSignature(msg ProductCommitmentMessage, expectedAuthority []byte) error {
	if len(expectedAuthority) != ed25519.PublicKeySize {
		return fmt.Errorf("%w: product authority public key must be %d bytes", ErrProductCommitmentUnauthorized, ed25519.PublicKeySize)
	}
	pub, err := decodeExactHex(msg.SignerPublicKeyEd25519, ed25519.PublicKeySize)
	if err != nil {
		return fmt.Errorf("%w: signer public key: %v", ErrProductCommitmentUnauthorized, err)
	}
	if !bytes.Equal(pub, expectedAuthority) {
		return fmt.Errorf("%w: signer is not the configured product authority", ErrProductCommitmentUnauthorized)
	}
	sig, err := decodeExactHex(msg.SignatureEd25519, ed25519.SignatureSize)
	if err != nil {
		return fmt.Errorf("%w: signature: %v", ErrProductCommitmentUnauthorized, err)
	}
	preimage, err := CanonicalProductCommitmentSignBytes(msg)
	if err != nil {
		return err
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), preimage, sig) {
		return fmt.Errorf("%w: signature verification failed", ErrProductCommitmentUnauthorized)
	}
	return nil
}

// SignProductCommitmentMessage is for isolated source/rehearsal tests. Its
// caller must use a non-production signer; runtime custody is not implemented
// in this package and this function does not change that fact.
func SignProductCommitmentMessage(unsigned ProductCommitmentMessage, privateKey ed25519.PrivateKey) (ProductCommitmentMessage, error) {
	if len(privateKey) != ed25519.PrivateKeySize {
		return ProductCommitmentMessage{}, fmt.Errorf("%w: private key size", ErrProductCommitmentUnauthorized)
	}
	pub := privateKey.Public().(ed25519.PublicKey)
	unsigned.SignerPublicKeyEd25519 = hex.EncodeToString(pub)
	unsigned.SignatureEd25519 = ""
	if err := validateProductCommitmentUnsignedFields(unsigned); err != nil {
		return ProductCommitmentMessage{}, err
	}
	preimage, err := CanonicalProductCommitmentSignBytes(unsigned)
	if err != nil {
		return ProductCommitmentMessage{}, err
	}
	unsigned.SignatureEd25519 = hex.EncodeToString(ed25519.Sign(privateKey, preimage))
	if err := validateProductCommitmentMessage(unsigned); err != nil {
		return ProductCommitmentMessage{}, err
	}
	return unsigned, nil
}

func validateProductCommitmentUnsignedFields(msg ProductCommitmentMessage) error {
	if msg.TypeURL != ProductCommitmentTypeURL || msg.SchemaVersion != ProductCommitmentSchemaVersion {
		return fmt.Errorf("%w: unexpected product commitment type or schema", ErrProductCommitmentMalformed)
	}
	if msg.ChainID != CanonicalChainID {
		return fmt.Errorf("%w: chainId must equal canonical D1A identity", ErrProductCommitmentMalformed)
	}
	if err := validateLowerHex(msg.GenesisAppStateSHA256, sha256.Size); err != nil {
		return fmt.Errorf("%w: genesisAppStateSha256: %v", ErrProductCommitmentMalformed, err)
	}
	if err := validateProductEffectID(msg.EffectID); err != nil {
		return err
	}
	expectedDigest, err := CanonicalProductCommitmentPayloadDigest(msg.Payload)
	if err != nil {
		return err
	}
	if msg.PayloadDigestSHA256 != expectedDigest {
		return fmt.Errorf("%w: payloadDigestSha256 does not match canonical payload", ErrProductCommitmentMalformed)
	}
	return nil
}

func validateProductCommitmentMessage(msg ProductCommitmentMessage) error {
	if err := validateProductCommitmentUnsignedFields(msg); err != nil {
		return err
	}
	if err := validateLowerHex(msg.SignerPublicKeyEd25519, ed25519.PublicKeySize); err != nil {
		return fmt.Errorf("%w: signerPublicKeyEd25519: %v", ErrProductCommitmentMalformed, err)
	}
	if err := validateLowerHex(msg.SignatureEd25519, ed25519.SignatureSize); err != nil {
		return fmt.Errorf("%w: signatureEd25519: %v", ErrProductCommitmentMalformed, err)
	}
	return nil
}

func validateProductCommitmentPayload(payload ProductCommitmentPayload) error {
	if !isProductOperationID(payload.OperationID) {
		return fmt.Errorf("%w: operationId must be a product.* identifier", ErrProductCommitmentMalformed)
	}
	for label, digest := range map[string]string{
		"requestDigestSha256":            payload.RequestDigestSHA256,
		"providerSettlementDigestSha256": payload.ProviderSettlementDigestSHA256,
		"archiveReadbackDigestSha256":    payload.ArchiveReadbackDigestSHA256,
	} {
		if err := validateLowerHex(digest, sha256.Size); err != nil {
			return fmt.Errorf("%w: %s: %v", ErrProductCommitmentMalformed, label, err)
		}
	}
	if payload.PrivacyClass != ProductCommitmentPrivacyClass || !payload.NoPrincipalTransfer {
		return fmt.Errorf("%w: product commitment must be sanitized and no-principal", ErrProductCommitmentMalformed)
	}
	return nil
}

func validateProductEffectID(effectID string) error {
	if effectID == "" || len(effectID) > ProductCommitmentMaxEffectID || !strings.HasPrefix(effectID, "aen-product-") {
		return fmt.Errorf("%w: effectId must be an aen-product-* identifier of at most %d bytes", ErrProductCommitmentMalformed, ProductCommitmentMaxEffectID)
	}
	for _, r := range effectID {
		if unicode.IsSpace(r) || r > unicode.MaxASCII || !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' || r == '.' || r == ':') {
			return fmt.Errorf("%w: effectId contains a disallowed character", ErrProductCommitmentMalformed)
		}
	}
	return nil
}

func isProductOperationID(value string) bool {
	if !strings.HasPrefix(value, "product.") || len(value) > 128 {
		return false
	}
	for _, r := range value {
		if r > unicode.MaxASCII || !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '.' || r == '_' || r == '-') {
			return false
		}
	}
	return true
}
