// Canary implements the smallest D1A typed no-principal state-transition candidate.
// It records a content-free effect registry entry. It never transfers principal,
// mutates bank/staking, or opens an economic power.
package app

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"unicode"
)

const (
	// CanaryTypeURL is the sole admitted D1A application transaction type.
	CanaryTypeURL = "agng.aen.d1a.v1.MsgRecordCanaryEffect"
	// CanaryMsgSchemaVersion freezes the typed canary message schema.
	CanaryMsgSchemaVersion = "agng-aen-d1a-canary-msg-v1"
	// CanaryPayloadKind is the only admitted payload kind.
	CanaryPayloadKind = "NO_PRINCIPAL_CONTENT_FREE_CANARY"
	// CanarySignDomain domain-separates canary signature preimages.
	CanarySignDomain = "agng/aen/d1a/canary-sign/v1"
	// CanaryPayloadDomain domain-separates payload digests.
	CanaryPayloadDomain = "agng/aen/d1a/canary-payload/v1"
	// CanaryEffectsDomain domain-separates the canary registry root.
	CanaryEffectsDomain = "agng/aen/d1a/canary-effects/v1"
	// CanaryMaxTxBytes bounds encoded transaction size.
	CanaryMaxTxBytes = 1024
	// CanaryMaxEffectIDBytes bounds the public logical effect identifier.
	CanaryMaxEffectIDBytes = 96
	// CanaryEventType is the single typed content-free event type.
	CanaryEventType = "agng.aen.d1a.v1.CanaryEffectRecorded"
	// CanaryQueryPathPrefix is the sole admitted application query path.
	CanaryQueryPathPrefix = "/aen/d1a/canary/effect/"

	// ApplicationVersionCanary is consensus-visible after the canary candidate is integrated.
	ApplicationVersionCanary uint64 = 2

	CodeCanaryMalformed    uint32 = 3
	CodeCanaryConflict     uint32 = 4
	CodeCanaryUnauthorized uint32 = 5
	CodeCanaryTooLarge     uint32 = 6
	CodeCanaryUnknownQuery uint32 = 7
)

var (
	// ErrCanaryMalformed marks schema, encoding, or field-validation failure.
	ErrCanaryMalformed = errors.New("AEN D1A canary message is malformed")
	// ErrCanaryConflict marks effect-ID reuse with a different payload digest.
	ErrCanaryConflict = errors.New("AEN D1A canary effect conflicts with an existing digest")
	// ErrCanaryUnauthorized marks a missing or invalid canary authority signature.
	ErrCanaryUnauthorized = errors.New("AEN D1A canary signature is unauthorized")
)

// CanaryPayload is the content-free, no-principal payload.
type CanaryPayload struct {
	Kind string `json:"kind"`
}

// CanaryMessage is the versioned typed canary transaction body (unsigned fields).
type CanaryMessage struct {
	TypeURL                string        `json:"typeUrl"`
	SchemaVersion          string        `json:"schemaVersion"`
	ChainID                string        `json:"chainId"`
	GenesisAppStateSHA256  string        `json:"genesisAppStateSha256"`
	EffectID               string        `json:"effectId"`
	PayloadDigestSHA256    string        `json:"payloadDigestSha256"`
	Payload                CanaryPayload `json:"payload"`
	SignerPublicKeyEd25519 string        `json:"signerPublicKeyEd25519"`
	SignatureEd25519       string        `json:"signatureEd25519"`
}

// CanaryEffectRecord is one committed canary registry entry.
type CanaryEffectRecord struct {
	EffectID            string `json:"effectId"`
	PayloadDigestSHA256 string `json:"payloadDigestSha256"`
	Height              int64  `json:"height"`
	Status              string `json:"status"`
}

// CanaryApplyResult is the deterministic outcome of applying one canary message.
type CanaryApplyResult struct {
	Code      uint32
	Log       string
	Codespace string
	// DuplicateTrue when effect ID + digest already existed (idempotent success).
	DuplicateTrue bool
	// Conflict when effect ID existed with a different digest.
	Conflict bool
	// EventAttributes are typed event attributes when a mutation or exact duplicate succeeds.
	EventAttributes []struct {
		Key   string
		Value string
	}
	// Record is the registry record after a successful apply.
	Record *CanaryEffectRecord
}

type canaryMessageWire struct {
	TypeURL                string         `json:"typeUrl"`
	SchemaVersion          string         `json:"schemaVersion"`
	ChainID                string         `json:"chainId"`
	GenesisAppStateSHA256  string         `json:"genesisAppStateSha256"`
	EffectID               string         `json:"effectId"`
	PayloadDigestSHA256    string         `json:"payloadDigestSha256"`
	Payload                canaryPayloadW `json:"payload"`
	SignerPublicKeyEd25519 string         `json:"signerPublicKeyEd25519"`
	SignatureEd25519       string         `json:"signatureEd25519"`
}

type canaryPayloadW struct {
	Kind string `json:"kind"`
}

// CanonicalCanaryPayloadDigest returns the domain-separated payload digest hex.
func CanonicalCanaryPayloadDigest(payload CanaryPayload) (string, error) {
	if payload.Kind != CanaryPayloadKind {
		return "", fmt.Errorf("%w: payload kind must equal %s", ErrCanaryMalformed, CanaryPayloadKind)
	}
	// Canonical payload is exactly the kind field — no free-form content.
	digest := framedHash(CanaryPayloadDomain, []byte(payload.Kind))
	return hex.EncodeToString(digest), nil
}

// CanonicalCanarySignBytes is the exact preimage the canary authority signs.
func CanonicalCanarySignBytes(msg CanaryMessage) ([]byte, error) {
	if err := validateCanaryUnsignedFields(msg); err != nil {
		return nil, err
	}
	// Signature and signer are excluded from the preimage.
	return framedHash(
		CanarySignDomain,
		[]byte(msg.TypeURL),
		[]byte(msg.SchemaVersion),
		[]byte(msg.ChainID),
		[]byte(msg.GenesisAppStateSHA256),
		[]byte(msg.EffectID),
		[]byte(msg.PayloadDigestSHA256),
		[]byte(msg.Payload.Kind),
	), nil
}

// EncodeCanaryTx returns canonical single-line JSON for the full signed message.
func EncodeCanaryTx(msg CanaryMessage) ([]byte, error) {
	if err := validateCanaryMessage(msg); err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(msg)
	if err != nil {
		return nil, fmt.Errorf("%w: marshal canary: %v", ErrCanaryMalformed, err)
	}
	if len(encoded) > CanaryMaxTxBytes {
		return nil, fmt.Errorf("%w: encoded canary exceeds %d bytes", ErrCanaryMalformed, CanaryMaxTxBytes)
	}
	return encoded, nil
}

// ParseCanaryTx decodes and validates a canary transaction without verifying the signature.
func ParseCanaryTx(tx []byte) (CanaryMessage, error) {
	if len(tx) == 0 {
		return CanaryMessage{}, fmt.Errorf("%w: empty transaction", ErrCanaryMalformed)
	}
	if len(tx) > CanaryMaxTxBytes {
		return CanaryMessage{}, fmt.Errorf("%w: transaction exceeds %d bytes", ErrCanaryMalformed, CanaryMaxTxBytes)
	}
	if err := rejectDuplicateJSONKeys(tx); err != nil {
		return CanaryMessage{}, fmt.Errorf("%w: duplicate canary field", ErrCanaryMalformed)
	}
	decoder := json.NewDecoder(bytes.NewReader(tx))
	decoder.DisallowUnknownFields()
	var wire canaryMessageWire
	if err := decoder.Decode(&wire); err != nil {
		return CanaryMessage{}, fmt.Errorf("%w: decode canary: %v", ErrCanaryMalformed, err)
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return CanaryMessage{}, fmt.Errorf("%w: trailing canary content", ErrCanaryMalformed)
	}
	msg := CanaryMessage{
		TypeURL:                wire.TypeURL,
		SchemaVersion:          wire.SchemaVersion,
		ChainID:                wire.ChainID,
		GenesisAppStateSHA256:  wire.GenesisAppStateSHA256,
		EffectID:               wire.EffectID,
		PayloadDigestSHA256:    wire.PayloadDigestSHA256,
		Payload:                CanaryPayload{Kind: wire.Payload.Kind},
		SignerPublicKeyEd25519: wire.SignerPublicKeyEd25519,
		SignatureEd25519:       wire.SignatureEd25519,
	}
	if err := validateCanaryMessage(msg); err != nil {
		return CanaryMessage{}, err
	}
	// Require canonical encoding equality (no whitespace / key reorder drift).
	canonical, err := json.Marshal(msg)
	if err != nil {
		return CanaryMessage{}, fmt.Errorf("%w: canonicalize canary", ErrCanaryMalformed)
	}
	if !bytes.Equal(tx, canonical) {
		return CanaryMessage{}, fmt.Errorf("%w: canary encoding is noncanonical", ErrCanaryMalformed)
	}
	return msg, nil
}

// VerifyCanarySignature checks the ed25519 signature over CanonicalCanarySignBytes.
func VerifyCanarySignature(msg CanaryMessage, expectedAuthority []byte) error {
	if len(expectedAuthority) != ed25519.PublicKeySize {
		return fmt.Errorf("%w: canary authority public key must be %d bytes", ErrCanaryUnauthorized, ed25519.PublicKeySize)
	}
	pub, err := decodeExactHex(msg.SignerPublicKeyEd25519, ed25519.PublicKeySize)
	if err != nil {
		return fmt.Errorf("%w: signer public key: %v", ErrCanaryUnauthorized, err)
	}
	if !bytes.Equal(pub, expectedAuthority) {
		return fmt.Errorf("%w: signer is not the configured canary authority", ErrCanaryUnauthorized)
	}
	sig, err := decodeExactHex(msg.SignatureEd25519, ed25519.SignatureSize)
	if err != nil {
		return fmt.Errorf("%w: signature: %v", ErrCanaryUnauthorized, err)
	}
	preimage, err := CanonicalCanarySignBytes(msg)
	if err != nil {
		return err
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), preimage, sig) {
		return fmt.Errorf("%w: signature verification failed", ErrCanaryUnauthorized)
	}
	return nil
}

// SignCanaryMessage produces a fully validated signed canary message.
func SignCanaryMessage(unsigned CanaryMessage, privateKey ed25519.PrivateKey) (CanaryMessage, error) {
	if len(privateKey) != ed25519.PrivateKeySize {
		return CanaryMessage{}, fmt.Errorf("%w: private key size", ErrCanaryUnauthorized)
	}
	pub := privateKey.Public().(ed25519.PublicKey)
	unsigned.SignerPublicKeyEd25519 = hex.EncodeToString(pub)
	unsigned.SignatureEd25519 = ""
	if err := validateCanaryUnsignedFields(unsigned); err != nil {
		return CanaryMessage{}, err
	}
	preimage, err := CanonicalCanarySignBytes(unsigned)
	if err != nil {
		return CanaryMessage{}, err
	}
	sig := ed25519.Sign(privateKey, preimage)
	unsigned.SignatureEd25519 = hex.EncodeToString(sig)
	if err := validateCanaryMessage(unsigned); err != nil {
		return CanaryMessage{}, err
	}
	return unsigned, nil
}

// CanaryEffectsRoot returns a deterministic root over the effect registry.
func CanaryEffectsRoot(effects map[string]CanaryEffectRecord) []byte {
	if len(effects) == 0 {
		return framedHash(CanaryEffectsDomain, []byte("empty"))
	}
	ids := make([]string, 0, len(effects))
	for id := range effects {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	fields := make([][]byte, 0, len(ids)*4)
	for _, id := range ids {
		record := effects[id]
		fields = append(fields,
			[]byte(record.EffectID),
			[]byte(record.PayloadDigestSHA256),
			int64Bytes(record.Height),
			[]byte(record.Status),
		)
	}
	return framedHash(CanaryEffectsDomain, fields...)
}

// ApplyCanaryEffect mutates the registry deterministically.
// The input map is cloned; the returned map is the next registry.
func ApplyCanaryEffect(
	effects map[string]CanaryEffectRecord,
	msg CanaryMessage,
	height int64,
) (map[string]CanaryEffectRecord, CanaryApplyResult) {
	result := CanaryApplyResult{Codespace: "aen_d1a"}
	if existing, ok := effects[msg.EffectID]; ok {
		if existing.PayloadDigestSHA256 != msg.PayloadDigestSHA256 {
			result.Code = CodeCanaryConflict
			result.Log = "canary effect id already bound to a different payload digest"
			result.Conflict = true
			return cloneCanaryEffects(effects), result
		}
		// Exact duplicate: no state change, success.
		copyRecord := existing
		result.Code = 0
		result.Log = "canary effect already recorded (exact duplicate)"
		result.DuplicateTrue = true
		result.Record = &copyRecord
		result.EventAttributes = canaryEventAttributes(copyRecord, true)
		return cloneCanaryEffects(effects), result
	}

	next := cloneCanaryEffects(effects)
	record := CanaryEffectRecord{
		EffectID:            msg.EffectID,
		PayloadDigestSHA256: msg.PayloadDigestSHA256,
		Height:              height,
		Status:              "RECORDED",
	}
	next[msg.EffectID] = record
	result.Code = 0
	result.Log = "canary effect recorded"
	result.Record = &record
	result.EventAttributes = canaryEventAttributes(record, false)
	return next, result
}

func canaryEventAttributes(record CanaryEffectRecord, duplicate bool) []struct {
	Key   string
	Value string
} {
	dup := "false"
	if duplicate {
		dup = "true"
	}
	return []struct {
		Key   string
		Value string
	}{
		{Key: "effect_id", Value: record.EffectID},
		{Key: "payload_digest_sha256", Value: record.PayloadDigestSHA256},
		{Key: "height", Value: fmt.Sprintf("%d", record.Height)},
		{Key: "status", Value: record.Status},
		{Key: "duplicate", Value: dup},
	}
}

func validateCanaryUnsignedFields(msg CanaryMessage) error {
	if msg.TypeURL != CanaryTypeURL {
		return fmt.Errorf("%w: typeUrl must equal %s", ErrCanaryMalformed, CanaryTypeURL)
	}
	if msg.SchemaVersion != CanaryMsgSchemaVersion {
		return fmt.Errorf("%w: schemaVersion must equal %s", ErrCanaryMalformed, CanaryMsgSchemaVersion)
	}
	if msg.ChainID != CanonicalChainID {
		return fmt.Errorf("%w: chainId must equal canonical D1A identity", ErrCanaryMalformed)
	}
	if err := validateLowerHex(msg.GenesisAppStateSHA256, sha256.Size); err != nil {
		return fmt.Errorf("%w: genesisAppStateSha256: %v", ErrCanaryMalformed, err)
	}
	if err := validateEffectID(msg.EffectID); err != nil {
		return err
	}
	if msg.Payload.Kind != CanaryPayloadKind {
		return fmt.Errorf("%w: payload.kind must equal %s", ErrCanaryMalformed, CanaryPayloadKind)
	}
	expectedDigest, err := CanonicalCanaryPayloadDigest(msg.Payload)
	if err != nil {
		return err
	}
	if msg.PayloadDigestSHA256 != expectedDigest {
		return fmt.Errorf("%w: payloadDigestSha256 does not match canonical payload", ErrCanaryMalformed)
	}
	return nil
}

func validateCanaryMessage(msg CanaryMessage) error {
	if err := validateCanaryUnsignedFields(msg); err != nil {
		return err
	}
	if err := validateLowerHex(msg.SignerPublicKeyEd25519, ed25519.PublicKeySize); err != nil {
		return fmt.Errorf("%w: signerPublicKeyEd25519: %v", ErrCanaryMalformed, err)
	}
	if err := validateLowerHex(msg.SignatureEd25519, ed25519.SignatureSize); err != nil {
		return fmt.Errorf("%w: signatureEd25519: %v", ErrCanaryMalformed, err)
	}
	return nil
}

func validateEffectID(effectID string) error {
	if effectID == "" || len(effectID) > CanaryMaxEffectIDBytes {
		return fmt.Errorf("%w: effectId length must be 1..%d", ErrCanaryMalformed, CanaryMaxEffectIDBytes)
	}
	for _, r := range effectID {
		if unicode.IsSpace(r) {
			return fmt.Errorf("%w: effectId must not contain whitespace", ErrCanaryMalformed)
		}
		if r > unicode.MaxASCII || !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' || r == '.' || r == ':') {
			return fmt.Errorf("%w: effectId contains disallowed character", ErrCanaryMalformed)
		}
	}
	if !strings.HasPrefix(effectID, "aen-canary-") {
		return fmt.Errorf("%w: effectId must start with aen-canary-", ErrCanaryMalformed)
	}
	return nil
}

func validateLowerHex(value string, byteLen int) error {
	if len(value) != byteLen*2 || strings.ToLower(value) != value {
		return errors.New("incorrect lower-hex length or case")
	}
	if _, err := hex.DecodeString(value); err != nil {
		return errors.New("invalid hex")
	}
	return nil
}

func decodeExactHex(value string, byteLen int) ([]byte, error) {
	if err := validateLowerHex(value, byteLen); err != nil {
		return nil, err
	}
	decoded, err := hex.DecodeString(value)
	if err != nil || len(decoded) != byteLen {
		return nil, errors.New("invalid hex")
	}
	return decoded, nil
}

func cloneCanaryEffects(effects map[string]CanaryEffectRecord) map[string]CanaryEffectRecord {
	if effects == nil {
		return map[string]CanaryEffectRecord{}
	}
	next := make(map[string]CanaryEffectRecord, len(effects))
	for k, v := range effects {
		next[k] = v
	}
	return next
}

// GenesisAppStateDigestHex returns SHA-256 of the exact canonical genesis app-state bytes.
func GenesisAppStateDigestHex(genesisAppState []byte) string {
	sum := sha256.Sum256(genesisAppState)
	return hex.EncodeToString(sum[:])
}
