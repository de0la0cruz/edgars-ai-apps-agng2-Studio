package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"

	abci "github.com/cometbft/cometbft/abci/types"
	"github.com/cometbft/cometbft/crypto/ed25519"
)

const (
	GenesisAppStateSchemaVersion       = "agng-aen-d1a-genesis-app-state-v1"
	GenesisProfile                     = "D1A_COMET_ONLY_EMPTY_BLOCKS_V1"
	CanonicalChainID                   = "agng-aen-devnet-1"
	CanonicalInitialHeight       int64 = 1
	CanonicalNativeAssetID             = "aen:agng-aen-devnet-1:native:aagng:v1"
	NativeBaseDenom                    = "aagng"
	SelfBondAmountBaseUnits            = "100000000000000000000000"
	SelfBondCommitmentKind             = "NATIVE_AGNG_SELF_BOND_IDENTITY_COMMITMENT_ONLY"

	consensusKeyFingerprintDomain = "agng/aen/d1a/consensus-public-key-fingerprint/v1"
)

// GenesisAppState is the complete D1A application state. It is an identity
// commitment and explicit nonclaim, not a bank or staking genesis state.
type GenesisAppState struct {
	SchemaVersion              string                     `json:"schemaVersion"`
	Profile                    string                     `json:"profile"`
	ChainID                    string                     `json:"chainId"`
	NativeAssetCanonicalID     string                     `json:"nativeAssetCanonicalId"`
	SelfBondIdentityCommitment SelfBondIdentityCommitment `json:"selfBondIdentityCommitment"`
}

// SelfBondIdentityCommitment binds the intended native denomination/amount to
// the sole consensus identity while explicitly asserting that no economic or
// token-weighted state has been created.
type SelfBondIdentityCommitment struct {
	Kind                                string `json:"kind"`
	BaseDenom                           string `json:"baseDenom"`
	AmountBaseUnits                     string `json:"amountBaseUnits"`
	ConsensusPublicKeyFingerprintSHA256 string `json:"consensusPublicKeyFingerprintSha256"`
	ConsensusPower                      int64  `json:"consensusPower"`
	BankBalanceCreated                  bool   `json:"bankBalanceCreated"`
	StakingValidatorCreated             bool   `json:"stakingValidatorCreated"`
	DelegationCreated                   bool   `json:"delegationCreated"`
	TokenWeightedPower                  bool   `json:"tokenWeightedPower"`
	Spendable                           bool   `json:"spendable"`
}

type genesisAppStateWire struct {
	SchemaVersion              string                         `json:"schemaVersion"`
	Profile                    string                         `json:"profile"`
	ChainID                    string                         `json:"chainId"`
	NativeAssetCanonicalID     string                         `json:"nativeAssetCanonicalId"`
	SelfBondIdentityCommitment selfBondIdentityCommitmentWire `json:"selfBondIdentityCommitment"`
}

type selfBondIdentityCommitmentWire struct {
	Kind                                string `json:"kind"`
	BaseDenom                           string `json:"baseDenom"`
	AmountBaseUnits                     string `json:"amountBaseUnits"`
	ConsensusPublicKeyFingerprintSHA256 string `json:"consensusPublicKeyFingerprintSha256"`
	ConsensusPower                      *int64 `json:"consensusPower"`
	BankBalanceCreated                  *bool  `json:"bankBalanceCreated"`
	StakingValidatorCreated             *bool  `json:"stakingValidatorCreated"`
	DelegationCreated                   *bool  `json:"delegationCreated"`
	TokenWeightedPower                  *bool  `json:"tokenWeightedPower"`
	Spendable                           *bool  `json:"spendable"`
}

// CanonicalGenesisAppState constructs exact canonical JSON for the sole D1A
// consensus public key. It does not generate a key.
func CanonicalGenesisAppState(consensusPublicKey []byte) ([]byte, error) {
	fingerprint, err := ConsensusPublicKeyFingerprint(consensusPublicKey)
	if err != nil {
		return nil, err
	}
	state := GenesisAppState{
		SchemaVersion:          GenesisAppStateSchemaVersion,
		Profile:                GenesisProfile,
		ChainID:                CanonicalChainID,
		NativeAssetCanonicalID: CanonicalNativeAssetID,
		SelfBondIdentityCommitment: SelfBondIdentityCommitment{
			Kind:                                SelfBondCommitmentKind,
			BaseDenom:                           NativeBaseDenom,
			AmountBaseUnits:                     SelfBondAmountBaseUnits,
			ConsensusPublicKeyFingerprintSHA256: fingerprint,
			ConsensusPower:                      1,
			BankBalanceCreated:                  false,
			StakingValidatorCreated:             false,
			DelegationCreated:                   false,
			TokenWeightedPower:                  false,
			Spendable:                           false,
		},
	}
	return json.Marshal(state)
}

// ParseGenesisAppState rejects unknown, missing, trailing, or economically
// active fields and returns canonical JSON bytes. JSON presentation is not an
// identity boundary: CometBFT's supported GenesisDoc.SaveAs helper indents a
// RawMessage, so semantically identical whitespace and object-key formatting
// must normalize to the same canonical application state.
func ParseGenesisAppState(data []byte) (GenesisAppState, []byte, error) {
	if err := rejectDuplicateJSONKeys(data); err != nil {
		return GenesisAppState{}, nil, fmt.Errorf("%w: duplicate genesis application-state field", ErrInvalidRequest)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var wire genesisAppStateWire
	if err := decoder.Decode(&wire); err != nil {
		return GenesisAppState{}, nil, fmt.Errorf("%w: decode genesis application state: %v", ErrInvalidRequest, err)
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return GenesisAppState{}, nil, fmt.Errorf("%w: trailing genesis application state", ErrInvalidRequest)
	}

	commitment := wire.SelfBondIdentityCommitment
	if commitment.ConsensusPower == nil || commitment.BankBalanceCreated == nil || commitment.StakingValidatorCreated == nil || commitment.DelegationCreated == nil || commitment.TokenWeightedPower == nil || commitment.Spendable == nil {
		return GenesisAppState{}, nil, fmt.Errorf("%w: every self-bond commitment field is required", ErrInvalidRequest)
	}
	state := GenesisAppState{
		SchemaVersion:          wire.SchemaVersion,
		Profile:                wire.Profile,
		ChainID:                wire.ChainID,
		NativeAssetCanonicalID: wire.NativeAssetCanonicalID,
		SelfBondIdentityCommitment: SelfBondIdentityCommitment{
			Kind:                                commitment.Kind,
			BaseDenom:                           commitment.BaseDenom,
			AmountBaseUnits:                     commitment.AmountBaseUnits,
			ConsensusPublicKeyFingerprintSHA256: commitment.ConsensusPublicKeyFingerprintSHA256,
			ConsensusPower:                      *commitment.ConsensusPower,
			BankBalanceCreated:                  *commitment.BankBalanceCreated,
			StakingValidatorCreated:             *commitment.StakingValidatorCreated,
			DelegationCreated:                   *commitment.DelegationCreated,
			TokenWeightedPower:                  *commitment.TokenWeightedPower,
			Spendable:                           *commitment.Spendable,
		},
	}
	if err := validateGenesisAppState(state); err != nil {
		return GenesisAppState{}, nil, err
	}
	canonical, err := json.Marshal(state)
	if err != nil {
		return GenesisAppState{}, nil, fmt.Errorf("%w: canonicalize genesis application state", ErrInvalidRequest)
	}
	return state, canonical, nil
}

func rejectDuplicateJSONKeys(data []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := consumeUniqueJSONValue(decoder); err != nil {
		return err
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON value")
	}
	return nil
}

func consumeUniqueJSONValue(decoder *json.Decoder) error {
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	delimiter, ok := token.(json.Delim)
	if !ok {
		return nil
	}
	switch delimiter {
	case '{':
		seen := make(map[string]struct{})
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return err
			}
			key, ok := keyToken.(string)
			if !ok {
				return errors.New("object key is not a string")
			}
			if _, duplicate := seen[key]; duplicate {
				return errors.New("duplicate object key")
			}
			seen[key] = struct{}{}
			if err := consumeUniqueJSONValue(decoder); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil || closing != json.Delim('}') {
			return errors.New("object is not closed")
		}
	case '[':
		for decoder.More() {
			if err := consumeUniqueJSONValue(decoder); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil || closing != json.Delim(']') {
			return errors.New("array is not closed")
		}
	default:
		return errors.New("unexpected JSON delimiter")
	}
	return nil
}

// ConsensusPublicKeyFingerprint domain-separates the raw 32-byte Ed25519
// consensus public key from every account, wallet, or cross-chain identity.
func ConsensusPublicKeyFingerprint(consensusPublicKey []byte) (string, error) {
	if len(consensusPublicKey) != 32 {
		return "", fmt.Errorf("%w: Ed25519 consensus public key must be 32 bytes", ErrInvalidRequest)
	}
	digest := framedHash(consensusKeyFingerprintDomain, []byte("cometbft/ed25519"), consensusPublicKey)
	return hex.EncodeToString(digest), nil
}

func validateGenesisAppState(state GenesisAppState) error {
	commitment := state.SelfBondIdentityCommitment
	if state.SchemaVersion != GenesisAppStateSchemaVersion || state.Profile != GenesisProfile || state.ChainID != CanonicalChainID || state.NativeAssetCanonicalID != CanonicalNativeAssetID {
		return fmt.Errorf("%w: noncanonical D1A genesis identity", ErrInvalidRequest)
	}
	if commitment.Kind != SelfBondCommitmentKind || commitment.BaseDenom != NativeBaseDenom || commitment.AmountBaseUnits != SelfBondAmountBaseUnits || commitment.ConsensusPower != 1 {
		return fmt.Errorf("%w: noncanonical self-bond identity commitment", ErrInvalidRequest)
	}
	if len(commitment.ConsensusPublicKeyFingerprintSHA256) != sha256.Size*2 || strings.ToLower(commitment.ConsensusPublicKeyFingerprintSHA256) != commitment.ConsensusPublicKeyFingerprintSHA256 {
		return fmt.Errorf("%w: consensus public-key fingerprint must be lowercase SHA-256", ErrInvalidRequest)
	}
	if _, err := hex.DecodeString(commitment.ConsensusPublicKeyFingerprintSHA256); err != nil {
		return fmt.Errorf("%w: consensus public-key fingerprint is not hexadecimal", ErrInvalidRequest)
	}
	if commitment.BankBalanceCreated || commitment.StakingValidatorCreated || commitment.DelegationCreated || commitment.TokenWeightedPower || commitment.Spendable {
		return fmt.Errorf("%w: D1A self-bond identity cannot create economic state", ErrInvalidRequest)
	}
	return nil
}

func validateGenesisValidator(request *abci.InitChainRequest, expectedFingerprint string) error {
	if len(request.Validators) != 1 {
		return fmt.Errorf("%w: InitChain requires exactly one consensus validator", ErrInvalidRequest)
	}
	validator := request.Validators[0]
	if validator.Power != 1 {
		return fmt.Errorf("%w: D1A consensus power must equal one", ErrInvalidRequest)
	}
	if validator.PubKeyType != ed25519.KeyType || len(validator.PubKeyBytes) != ed25519.PubKeySize {
		return fmt.Errorf("%w: sole consensus validator must use a 32-byte Ed25519 key", ErrInvalidRequest)
	}
	fingerprint, err := ConsensusPublicKeyFingerprint(validator.PubKeyBytes)
	if err != nil {
		return err
	}
	if fingerprint != expectedFingerprint {
		return fmt.Errorf("%w: consensus validator fingerprint mismatch", ErrInvalidRequest)
	}
	return nil
}
