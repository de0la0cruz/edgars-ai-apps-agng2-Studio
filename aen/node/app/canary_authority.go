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
	"os"
	"strings"
)

const (
	// CanaryAuthorityPublicFileSchema is the non-secret public authority file.
	CanaryAuthorityPublicFileSchema = "agng-aen-d1a-canary-authority-public-v1"
	// CanaryAuthorityPublicFileName is relative to the runtime config directory.
	CanaryAuthorityPublicFileName = "canary-authority.public-v1.json"
	// CanaryAuthorityModeOneShotEffectScoped is the only admissible production mode.
	// It binds exactly one effect ID + payload digest and needs no second admin
	// mutation to close (EFFECT_SCOPED_SOURCE_AUTHORITY).
	CanaryAuthorityModeOneShotEffectScoped = "ONE_SHOT_EFFECT_SCOPED"
)

// CanaryAuthorityPublicFile is a content-free public-key + one-shot effect binding.
// It must never contain private keys, seeds, or signatures.
type CanaryAuthorityPublicFile struct {
	SchemaVersion             string `json:"schemaVersion"`
	Kind                      string `json:"kind"`
	ChainID                   string `json:"chainId"`
	SignerPublicKeyEd25519Hex string `json:"signerPublicKeyEd25519Hex"`
	// Role is informational; the only admitted role is APPLICATION_CANARY_AUTHORITY.
	Role string `json:"role"`
	// Mode must be ONE_SHOT_EFFECT_SCOPED for production enablement.
	Mode string `json:"mode"`
	// AllowedEffectID is the sole public logical effect identifier this authority may sign.
	AllowedEffectID string `json:"allowedEffectId"`
	// AllowedPayloadDigestSHA256 is the sole payload digest this authority may sign.
	AllowedPayloadDigestSHA256 string `json:"allowedPayloadDigestSha256"`
}

// CanaryAuthority is the runtime projection of the public authority file.
type CanaryAuthority struct {
	PublicKey            ed25519.PublicKey
	Mode                 string
	AllowedEffectID      string
	AllowedPayloadDigest string
}

// LoadCanaryAuthority loads an optional non-secret public authority file.
// Missing file → (nil, nil) meaning EMPTY_FAIL_CLOSED.
// Present but invalid → error.
func LoadCanaryAuthority(configRoot *os.Root, fileName string) (*CanaryAuthority, error) {
	if configRoot == nil {
		return nil, nil
	}
	if fileName == "" {
		fileName = CanaryAuthorityPublicFileName
	}
	data, err := configRoot.ReadFile(fileName)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%w: read canary authority public file: %v", ErrInvalidRequest, err)
	}
	if err := rejectDuplicateJSONKeys(data); err != nil {
		return nil, fmt.Errorf("%w: canary authority public file has duplicate keys", ErrInvalidRequest)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var file CanaryAuthorityPublicFile
	if err := decoder.Decode(&file); err != nil {
		return nil, fmt.Errorf("%w: decode canary authority public file: %v", ErrInvalidRequest, err)
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("%w: trailing canary authority public content", ErrInvalidRequest)
	}
	if file.SchemaVersion != CanaryAuthorityPublicFileSchema {
		return nil, fmt.Errorf("%w: unexpected canary authority schema", ErrInvalidRequest)
	}
	if file.Kind != "agng.aen.d1a.canary-authority.public.v1" {
		return nil, fmt.Errorf("%w: unexpected canary authority kind", ErrInvalidRequest)
	}
	if file.ChainID != CanonicalChainID {
		return nil, fmt.Errorf("%w: canary authority chainId mismatch", ErrInvalidRequest)
	}
	if file.Role != "APPLICATION_CANARY_AUTHORITY" {
		return nil, fmt.Errorf("%w: canary authority role must be APPLICATION_CANARY_AUTHORITY", ErrInvalidRequest)
	}
	if file.Mode != CanaryAuthorityModeOneShotEffectScoped {
		return nil, fmt.Errorf("%w: canary authority mode must be %s", ErrInvalidRequest, CanaryAuthorityModeOneShotEffectScoped)
	}
	if err := validateEffectID(file.AllowedEffectID); err != nil {
		return nil, fmt.Errorf("%w: allowedEffectId: %v", ErrInvalidRequest, err)
	}
	if err := validateLowerHex(file.AllowedPayloadDigestSHA256, sha256.Size); err != nil {
		return nil, fmt.Errorf("%w: allowedPayloadDigestSha256: %v", ErrInvalidRequest, err)
	}
	// Reject any field value that looks like a private key (64-byte hex = 128 chars).
	if len(file.SignerPublicKeyEd25519Hex) != ed25519.PublicKeySize*2 {
		return nil, fmt.Errorf("%w: canary authority public key must be 32-byte lower-hex", ErrInvalidRequest)
	}
	if strings.ToLower(file.SignerPublicKeyEd25519Hex) != file.SignerPublicKeyEd25519Hex {
		return nil, fmt.Errorf("%w: canary authority public key must be lower-hex", ErrInvalidRequest)
	}
	pub, err := hex.DecodeString(file.SignerPublicKeyEd25519Hex)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("%w: invalid canary authority public key hex", ErrInvalidRequest)
	}
	return &CanaryAuthority{
		PublicKey:            ed25519.PublicKey(pub),
		Mode:                 file.Mode,
		AllowedEffectID:      file.AllowedEffectID,
		AllowedPayloadDigest: file.AllowedPayloadDigestSHA256,
	}, nil
}

// LoadCanaryAuthorityPublicKey is retained for call sites that only need the key.
// Prefer LoadCanaryAuthority for full one-shot binding.
func LoadCanaryAuthorityPublicKey(configRoot *os.Root, fileName string) (ed25519.PublicKey, error) {
	auth, err := LoadCanaryAuthority(configRoot, fileName)
	if err != nil || auth == nil {
		return nil, err
	}
	return bytes.Clone(auth.PublicKey), nil
}

// CanaryAuthorityState classifies EMPTY_FAIL_CLOSED vs EXACT_ADMITTED_PUBLIC_ADDRESS.
func CanaryAuthorityState(pub ed25519.PublicKey) string {
	if len(pub) != ed25519.PublicKeySize {
		return "EMPTY_FAIL_CLOSED"
	}
	return "EXACT_ADMITTED_PUBLIC_ADDRESS"
}

// CanaryAuthorityStateFromFull classifies using the full authority projection.
func CanaryAuthorityStateFromFull(auth *CanaryAuthority) string {
	if auth == nil || len(auth.PublicKey) != ed25519.PublicKeySize {
		return "EMPTY_FAIL_CLOSED"
	}
	return "EXACT_ADMITTED_PUBLIC_ADDRESS"
}

// MatchesEffectScoped returns true when the message is exactly the one-shot admitted effect.
func (a *CanaryAuthority) MatchesEffectScoped(effectID, payloadDigest string) bool {
	if a == nil {
		return false
	}
	return a.AllowedEffectID == effectID && a.AllowedPayloadDigest == payloadDigest
}
