package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/internal/securefile"
)

const (
	stateFileFormatV1   = "agng-aen-d1a-state-v1"
	stateFileFormatV2   = "agng-aen-d1a-state-v2"
	stateFileFormat     = "agng-aen-d1a-state-v3"
	stateRecordDomain   = "agng/aen/d1a/state-record/v1"
	stateRecordDomainV2 = "agng/aen/d1a/state-record/v2"
	stateRecordDomainV3 = "agng/aen/d1a/state-record/v3"
	// stateFileMaxBytes bounds the durable state file; canary registry stays small.
	stateFileMaxBytes = 65536
)

var ErrMalformedState = errors.New("malformed AEN D1A state")

// DurableState is the full committed application state including the canary registry.
type DurableState struct {
	Height        int64
	AppHash       []byte
	BlockHash     []byte
	CanaryEffects map[string]CanaryEffectRecord
	// CanaryOneShotConsumed is true after the first distinct production canary
	// effect is recorded; further new effect IDs fail closed.
	CanaryOneShotConsumed bool
	// LoadedFromV1 is true when the on-disk record was state-v1 and must be
	// rewritten as v2 on the next Commit (activation migration marker).
	LoadedFromV1 bool
}

type stateRecordV1 struct {
	Format        string `json:"format"`
	ChainID       string `json:"chain_id"`
	InitialHeight int64  `json:"initial_height"`
	Height        int64  `json:"height"`
	GenesisHash   string `json:"genesis_hash_sha256"`
	AppHash       string `json:"app_hash_sha256"`
	BlockHash     string `json:"block_hash_sha256"`
	Checksum      string `json:"record_checksum_sha256"`
}

type stateRecordV2 struct {
	Format                string                   `json:"format"`
	ChainID               string                   `json:"chain_id"`
	InitialHeight         int64                    `json:"initial_height"`
	Height                int64                    `json:"height"`
	GenesisHash           string                   `json:"genesis_hash_sha256"`
	AppHash               string                   `json:"app_hash_sha256"`
	BlockHash             string                   `json:"block_hash_sha256"`
	CanaryEffects         []canaryEffectRecordWire `json:"canary_effects"`
	CanaryOneShotConsumed bool                     `json:"canary_one_shot_consumed"`
	Checksum              string                   `json:"record_checksum_sha256"`
}

type canaryEffectRecordWire struct {
	EffectID            string `json:"effect_id"`
	PayloadDigestSHA256 string `json:"payload_digest_sha256"`
	Height              int64  `json:"height"`
	Status              string `json:"status"`
}

func loadState(root *os.Root, name string, chainID string, initialHeight int64, genesisHash []byte) (DurableState, error) {
	data, _, err := securefile.ReadPrivate(root, name, stateFileMaxBytes)
	if errors.Is(err, os.ErrNotExist) {
		return DurableState{
			Height:        0,
			AppHash:       bytes.Clone(genesisHash),
			BlockHash:     make([]byte, sha256.Size),
			CanaryEffects: map[string]CanaryEffectRecord{},
		}, nil
	}
	if err != nil {
		return DurableState{}, fmt.Errorf("%w: open state: %v", ErrMalformedState, err)
	}

	// Probe format field without accepting unknown fields later.
	var probe struct {
		Format string `json:"format"`
	}
	if err := json.Unmarshal(data, &probe); err != nil {
		return DurableState{}, fmt.Errorf("%w: decode state format: %v", ErrMalformedState, err)
	}

	switch probe.Format {
	case stateFileFormatV1:
		record, err := decodeStateRecordV1(data)
		if err != nil {
			return DurableState{}, err
		}
		if err := validateStateIdentity(record.ChainID, record.InitialHeight, record.GenesisHash, chainID, initialHeight, genesisHash); err != nil {
			return DurableState{}, err
		}
		if record.Height < initialHeight {
			return DurableState{}, fmt.Errorf("%w: committed height precedes initial height", ErrMalformedState)
		}
		appHash, err := decodeHash(record.AppHash)
		if err != nil {
			return DurableState{}, fmt.Errorf("%w: invalid application hash", ErrMalformedState)
		}
		blockHash, err := decodeHash(record.BlockHash)
		if err != nil {
			return DurableState{}, fmt.Errorf("%w: invalid block hash", ErrMalformedState)
		}
		if record.Checksum != checksumRecordV1(record) {
			return DurableState{}, fmt.Errorf("%w: record checksum mismatch", ErrMalformedState)
		}
		// Safe activation migration: preserve height/hashes; empty canary registry.
		return DurableState{
			Height:        record.Height,
			AppHash:       appHash,
			BlockHash:     blockHash,
			CanaryEffects: map[string]CanaryEffectRecord{},
			LoadedFromV1:  true,
		}, nil
	case stateFileFormatV2:
		// v2: canary effects only; one-shot flag defaults false (no production canary yet).
		record, err := decodeStateRecordV2Legacy(data)
		if err != nil {
			return DurableState{}, err
		}
		if err := validateStateIdentity(record.ChainID, record.InitialHeight, record.GenesisHash, chainID, initialHeight, genesisHash); err != nil {
			return DurableState{}, err
		}
		if record.Height < initialHeight {
			return DurableState{}, fmt.Errorf("%w: committed height precedes initial height", ErrMalformedState)
		}
		appHash, err := decodeHash(record.AppHash)
		if err != nil {
			return DurableState{}, fmt.Errorf("%w: invalid application hash", ErrMalformedState)
		}
		blockHash, err := decodeHash(record.BlockHash)
		if err != nil {
			return DurableState{}, fmt.Errorf("%w: invalid block hash", ErrMalformedState)
		}
		effects, err := decodeCanaryEffects(record.CanaryEffects)
		if err != nil {
			return DurableState{}, err
		}
		if record.Checksum != checksumRecordV2Legacy(record) {
			return DurableState{}, fmt.Errorf("%w: record checksum mismatch", ErrMalformedState)
		}
		return DurableState{
			Height:                record.Height,
			AppHash:               appHash,
			BlockHash:             blockHash,
			CanaryEffects:         effects,
			CanaryOneShotConsumed: len(effects) > 0,
		}, nil
	case stateFileFormat:
		record, err := decodeStateRecordV3(data)
		if err != nil {
			return DurableState{}, err
		}
		if err := validateStateIdentity(record.ChainID, record.InitialHeight, record.GenesisHash, chainID, initialHeight, genesisHash); err != nil {
			return DurableState{}, err
		}
		if record.Height < initialHeight {
			return DurableState{}, fmt.Errorf("%w: committed height precedes initial height", ErrMalformedState)
		}
		appHash, err := decodeHash(record.AppHash)
		if err != nil {
			return DurableState{}, fmt.Errorf("%w: invalid application hash", ErrMalformedState)
		}
		blockHash, err := decodeHash(record.BlockHash)
		if err != nil {
			return DurableState{}, fmt.Errorf("%w: invalid block hash", ErrMalformedState)
		}
		effects, err := decodeCanaryEffects(record.CanaryEffects)
		if err != nil {
			return DurableState{}, err
		}
		if record.Checksum != checksumRecordV3(record) {
			return DurableState{}, fmt.Errorf("%w: record checksum mismatch", ErrMalformedState)
		}
		return DurableState{
			Height:                record.Height,
			AppHash:               appHash,
			BlockHash:             blockHash,
			CanaryEffects:         effects,
			CanaryOneShotConsumed: record.CanaryOneShotConsumed,
		}, nil
	default:
		return DurableState{}, fmt.Errorf("%w: unknown state format %q", ErrMalformedState, probe.Format)
	}
}

func saveState(root *os.Root, name string, chainID string, initialHeight int64, genesisHash []byte, state DurableState) error {
	if len(genesisHash) != sha256.Size || len(state.AppHash) != sha256.Size || len(state.BlockHash) != sha256.Size || state.Height < initialHeight {
		return fmt.Errorf("%w: refusing invalid state write", ErrMalformedState)
	}
	if state.CanaryEffects == nil {
		state.CanaryEffects = map[string]CanaryEffectRecord{}
	}

	effectsWire := encodeCanaryEffects(state.CanaryEffects)
	record := stateRecordV2{
		Format:                stateFileFormat,
		ChainID:               chainID,
		InitialHeight:         initialHeight,
		Height:                state.Height,
		GenesisHash:           hex.EncodeToString(genesisHash),
		AppHash:               hex.EncodeToString(state.AppHash),
		BlockHash:             hex.EncodeToString(state.BlockHash),
		CanaryEffects:         effectsWire,
		CanaryOneShotConsumed: state.CanaryOneShotConsumed,
	}
	record.Checksum = checksumRecordV3(record)
	data, err := json.Marshal(record)
	if err != nil {
		return fmt.Errorf("encode AEN D1A state: %w", err)
	}
	data = append(data, '\n')

	if err := securefile.AtomicWritePrivate(root, name, data, stateFileMaxBytes); err != nil {
		return fmt.Errorf("%w: persist state: %v", ErrMalformedState, err)
	}
	return nil
}

func validateStateIdentity(recordChainID string, recordInitialHeight int64, recordGenesisHash string, chainID string, initialHeight int64, genesisHash []byte) error {
	if recordChainID != chainID || recordInitialHeight != initialHeight || recordGenesisHash != hex.EncodeToString(genesisHash) {
		return fmt.Errorf("%w: state identity mismatch", ErrMalformedState)
	}
	return nil
}

func decodeStateRecordV1(data []byte) (stateRecordV1, error) {
	if err := rejectDuplicateJSONKeys(data); err != nil {
		return stateRecordV1{}, fmt.Errorf("%w: duplicate or malformed state field", ErrMalformedState)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var record stateRecordV1
	if err := decoder.Decode(&record); err != nil {
		return stateRecordV1{}, fmt.Errorf("%w: decode state: %v", ErrMalformedState, err)
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return stateRecordV1{}, fmt.Errorf("%w: trailing state content", ErrMalformedState)
	}
	canonical, err := json.Marshal(record)
	if err != nil {
		return stateRecordV1{}, fmt.Errorf("%w: canonicalize state record", ErrMalformedState)
	}
	canonical = append(canonical, '\n')
	if !bytes.Equal(data, canonical) {
		return stateRecordV1{}, fmt.Errorf("%w: state record encoding is noncanonical", ErrMalformedState)
	}
	return record, nil
}

// stateRecordV2Legacy is the pre-one-shot v2 on-disk shape (no canary_one_shot_consumed).
type stateRecordV2Legacy struct {
	Format        string                   `json:"format"`
	ChainID       string                   `json:"chain_id"`
	InitialHeight int64                    `json:"initial_height"`
	Height        int64                    `json:"height"`
	GenesisHash   string                   `json:"genesis_hash_sha256"`
	AppHash       string                   `json:"app_hash_sha256"`
	BlockHash     string                   `json:"block_hash_sha256"`
	CanaryEffects []canaryEffectRecordWire `json:"canary_effects"`
	Checksum      string                   `json:"record_checksum_sha256"`
}

func decodeStateRecordV2Legacy(data []byte) (stateRecordV2Legacy, error) {
	if err := rejectDuplicateJSONKeys(data); err != nil {
		return stateRecordV2Legacy{}, fmt.Errorf("%w: duplicate or malformed state field", ErrMalformedState)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var record stateRecordV2Legacy
	if err := decoder.Decode(&record); err != nil {
		return stateRecordV2Legacy{}, fmt.Errorf("%w: decode state: %v", ErrMalformedState, err)
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return stateRecordV2Legacy{}, fmt.Errorf("%w: trailing state content", ErrMalformedState)
	}
	if record.CanaryEffects == nil {
		record.CanaryEffects = []canaryEffectRecordWire{}
	}
	if !canaryEffectsSorted(record.CanaryEffects) {
		return stateRecordV2Legacy{}, fmt.Errorf("%w: canary_effects must be sorted by effect_id", ErrMalformedState)
	}
	check := record
	check.Checksum = checksumRecordV2Legacy(check)
	canonical, err := json.Marshal(check)
	if err != nil {
		return stateRecordV2Legacy{}, fmt.Errorf("%w: canonicalize state record", ErrMalformedState)
	}
	canonical = append(canonical, '\n')
	if !bytes.Equal(data, canonical) {
		return stateRecordV2Legacy{}, fmt.Errorf("%w: state record encoding is noncanonical", ErrMalformedState)
	}
	record.Checksum = check.Checksum
	return record, nil
}

func decodeStateRecordV3(data []byte) (stateRecordV2, error) {
	if err := rejectDuplicateJSONKeys(data); err != nil {
		return stateRecordV2{}, fmt.Errorf("%w: duplicate or malformed state field", ErrMalformedState)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var record stateRecordV2
	if err := decoder.Decode(&record); err != nil {
		return stateRecordV2{}, fmt.Errorf("%w: decode state: %v", ErrMalformedState, err)
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return stateRecordV2{}, fmt.Errorf("%w: trailing state content", ErrMalformedState)
	}
	if record.CanaryEffects == nil {
		record.CanaryEffects = []canaryEffectRecordWire{}
	}
	if !canaryEffectsSorted(record.CanaryEffects) {
		return stateRecordV2{}, fmt.Errorf("%w: canary_effects must be sorted by effect_id", ErrMalformedState)
	}
	check := record
	check.Checksum = checksumRecordV3(check)
	canonical, err := json.Marshal(check)
	if err != nil {
		return stateRecordV2{}, fmt.Errorf("%w: canonicalize state record", ErrMalformedState)
	}
	canonical = append(canonical, '\n')
	if !bytes.Equal(data, canonical) {
		return stateRecordV2{}, fmt.Errorf("%w: state record encoding is noncanonical", ErrMalformedState)
	}
	record.Checksum = check.Checksum
	return record, nil
}

func encodeCanaryEffects(effects map[string]CanaryEffectRecord) []canaryEffectRecordWire {
	if len(effects) == 0 {
		return []canaryEffectRecordWire{}
	}
	ids := make([]string, 0, len(effects))
	for id := range effects {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	out := make([]canaryEffectRecordWire, 0, len(ids))
	for _, id := range ids {
		r := effects[id]
		out = append(out, canaryEffectRecordWire{
			EffectID:            r.EffectID,
			PayloadDigestSHA256: r.PayloadDigestSHA256,
			Height:              r.Height,
			Status:              r.Status,
		})
	}
	return out
}

func decodeCanaryEffects(wire []canaryEffectRecordWire) (map[string]CanaryEffectRecord, error) {
	if wire == nil {
		return map[string]CanaryEffectRecord{}, nil
	}
	if !canaryEffectsSorted(wire) {
		return nil, fmt.Errorf("%w: canary_effects must be sorted by effect_id", ErrMalformedState)
	}
	out := make(map[string]CanaryEffectRecord, len(wire))
	for _, item := range wire {
		if item.EffectID == "" || item.Status != "RECORDED" {
			return nil, fmt.Errorf("%w: invalid canary effect record", ErrMalformedState)
		}
		if err := validateLowerHex(item.PayloadDigestSHA256, sha256.Size); err != nil {
			return nil, fmt.Errorf("%w: invalid canary payload digest", ErrMalformedState)
		}
		if _, exists := out[item.EffectID]; exists {
			return nil, fmt.Errorf("%w: duplicate canary effect id", ErrMalformedState)
		}
		out[item.EffectID] = CanaryEffectRecord{
			EffectID:            item.EffectID,
			PayloadDigestSHA256: item.PayloadDigestSHA256,
			Height:              item.Height,
			Status:              item.Status,
		}
	}
	return out, nil
}

func mustDecodeCanaryEffects(wire []canaryEffectRecordWire) map[string]CanaryEffectRecord {
	out, err := decodeCanaryEffects(wire)
	if err != nil {
		return map[string]CanaryEffectRecord{}
	}
	return out
}

func canaryEffectsSorted(wire []canaryEffectRecordWire) bool {
	for i := 1; i < len(wire); i++ {
		if wire[i-1].EffectID >= wire[i].EffectID {
			return false
		}
	}
	return true
}

func decodeHash(value string) ([]byte, error) {
	if len(value) != sha256.Size*2 || strings.ToLower(value) != value {
		return nil, errors.New("incorrect encoded hash length")
	}
	decoded, err := hex.DecodeString(value)
	if err != nil || len(decoded) != sha256.Size {
		return nil, errors.New("invalid encoded hash")
	}
	return decoded, nil
}

func checksumRecordV1(record stateRecordV1) string {
	digest := framedHash(
		stateRecordDomain,
		[]byte(record.Format),
		[]byte(record.ChainID),
		int64Bytes(record.InitialHeight),
		int64Bytes(record.Height),
		[]byte(record.GenesisHash),
		[]byte(record.AppHash),
		[]byte(record.BlockHash),
	)
	return hex.EncodeToString(digest)
}

func checksumRecordV2Legacy(record stateRecordV2Legacy) string {
	effects := mustDecodeCanaryEffects(record.CanaryEffects)
	canaryRoot := CanaryEffectsRoot(effects)
	digest := framedHash(
		stateRecordDomainV2,
		[]byte(record.Format),
		[]byte(record.ChainID),
		int64Bytes(record.InitialHeight),
		int64Bytes(record.Height),
		[]byte(record.GenesisHash),
		[]byte(record.AppHash),
		[]byte(record.BlockHash),
		canaryRoot,
	)
	return hex.EncodeToString(digest)
}

func checksumRecordV3(record stateRecordV2) string {
	effects := mustDecodeCanaryEffects(record.CanaryEffects)
	canaryRoot := CanaryEffectsRoot(effects)
	oneShot := []byte("0")
	if record.CanaryOneShotConsumed {
		oneShot = []byte("1")
	}
	digest := framedHash(
		stateRecordDomainV3,
		[]byte(record.Format),
		[]byte(record.ChainID),
		int64Bytes(record.InitialHeight),
		int64Bytes(record.Height),
		[]byte(record.GenesisHash),
		[]byte(record.AppHash),
		[]byte(record.BlockHash),
		canaryRoot,
		oneShot,
	)
	return hex.EncodeToString(digest)
}
