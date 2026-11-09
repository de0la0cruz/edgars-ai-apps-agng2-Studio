// Package storemigrate translates CometBFT v1.x state-store representations
// into CometBFT v0.38-family wire encodings for same-history open.
//
// Primary delta: v1 Validator messages persist pub_key_type (field 6) and
// pub_key_bytes (field 5) and leave the nested PublicKey (field 2) empty.
// v0.38 only reads field 2, which yields "fromproto: key type <nil> is not supported".
//
// This package rewrites only store wire encodings. It does not mutate block
// bytes, AppHash, chain ID, heights, or application state.
package storemigrate

import (
	"encoding/binary"
	"fmt"
	"strings"
)

// Report summarizes a single migration pass.
type Report struct {
	KeysScanned          int
	KeysRewritten        int
	ValidatorsRewritten  int
	ConsensusParamsSeen  int
	StateKeyRewritten    bool
	SkippedUnchangedKeys int
	Notes                []string
}

// MigrateStateDBKey rewrites one state.db value if it is a State, ValidatorsInfo,
// or ConsensusParamsInfo payload that needs v1→v0.38 adaptation.
// Returns the original value when no rewrite is required.
func MigrateStateDBKey(key, value []byte) (out []byte, rewritten bool, validatorsTouched int, err error) {
	if len(value) == 0 {
		return value, false, 0, nil
	}
	ks := string(key)
	switch {
	case ks == "stateKey":
		out, validatorsTouched, err = migrateState(value)
		if err != nil {
			return nil, false, 0, fmt.Errorf("stateKey: %w", err)
		}
		return out, !bytesEqual(value, out), validatorsTouched, nil
	case strings.HasPrefix(ks, "validatorsKey:"):
		out, validatorsTouched, err = migrateValidatorsInfo(value)
		if err != nil {
			return nil, false, 0, fmt.Errorf("%s: %w", ks, err)
		}
		return out, !bytesEqual(value, out), validatorsTouched, nil
	case strings.HasPrefix(ks, "consensusParamsKey:"):
		out, err = migrateConsensusParamsInfo(value)
		if err != nil {
			return nil, false, 0, fmt.Errorf("%s: %w", ks, err)
		}
		return out, !bytesEqual(value, out), 0, nil
	default:
		// ABCI response keys and other state-db records are left untouched.
		return value, false, 0, nil
	}
}

func migrateState(value []byte) ([]byte, int, error) {
	// State fields of interest:
	//  6 next_validators, 7 validators, 8 last_validators  → ValidatorSet
	// 10 consensus_params → ConsensusParams
	fields, err := parseMessage(value)
	if err != nil {
		return nil, 0, err
	}
	touched := 0
	var out []protoField
	for _, f := range fields {
		switch f.num {
		case 6, 7, 8:
			if f.wire != wireBytes {
				return nil, 0, fmt.Errorf("state field %d: expected length-delimited", f.num)
			}
			rewritten, n, err := migrateValidatorSet(f.data)
			if err != nil {
				return nil, 0, fmt.Errorf("state field %d: %w", f.num, err)
			}
			touched += n
			out = append(out, protoField{num: f.num, wire: wireBytes, data: rewritten})
		case 10:
			if f.wire != wireBytes {
				return nil, 0, fmt.Errorf("state field 10: expected length-delimited")
			}
			rewritten, err := migrateConsensusParams(f.data)
			if err != nil {
				return nil, 0, fmt.Errorf("state consensus_params: %w", err)
			}
			out = append(out, protoField{num: f.num, wire: wireBytes, data: rewritten})
		default:
			out = append(out, f)
		}
	}
	return encodeMessage(out), touched, nil
}

func migrateValidatorsInfo(value []byte) ([]byte, int, error) {
	// ValidatorsInfo: 1 validator_set, 2 last_height_changed
	fields, err := parseMessage(value)
	if err != nil {
		return nil, 0, err
	}
	touched := 0
	var out []protoField
	for _, f := range fields {
		if f.num == 1 && f.wire == wireBytes {
			rewritten, n, err := migrateValidatorSet(f.data)
			if err != nil {
				return nil, 0, err
			}
			touched += n
			out = append(out, protoField{num: f.num, wire: wireBytes, data: rewritten})
			continue
		}
		out = append(out, f)
	}
	return encodeMessage(out), touched, nil
}

func migrateConsensusParamsInfo(value []byte) ([]byte, error) {
	// ConsensusParamsInfo: 1 consensus_params, 2 last_height_changed
	fields, err := parseMessage(value)
	if err != nil {
		return nil, err
	}
	var out []protoField
	for _, f := range fields {
		if f.num == 1 && f.wire == wireBytes {
			rewritten, err := migrateConsensusParams(f.data)
			if err != nil {
				return nil, err
			}
			out = append(out, protoField{num: f.num, wire: wireBytes, data: rewritten})
			continue
		}
		out = append(out, f)
	}
	return encodeMessage(out), nil
}

func migrateValidatorSet(value []byte) ([]byte, int, error) {
	// ValidatorSet: 1 validators (repeated), 2 proposer, 3 total_voting_power
	if len(value) == 0 {
		return value, 0, nil
	}
	fields, err := parseMessage(value)
	if err != nil {
		return nil, 0, err
	}
	touched := 0
	var out []protoField
	for _, f := range fields {
		if (f.num == 1 || f.num == 2) && f.wire == wireBytes {
			rewritten, changed, err := migrateValidator(f.data)
			if err != nil {
				return nil, 0, fmt.Errorf("validator field %d: %w", f.num, err)
			}
			if changed {
				touched++
			}
			out = append(out, protoField{num: f.num, wire: wireBytes, data: rewritten})
			continue
		}
		out = append(out, f)
	}
	return encodeMessage(out), touched, nil
}

func migrateValidator(value []byte) ([]byte, bool, error) {
	// Validator (v1):
	// 1 address, 2 pub_key (deprecated/empty), 3 voting_power, 4 proposer_priority,
	// 5 pub_key_bytes, 6 pub_key_type
	fields, err := parseMessage(value)
	if err != nil {
		return nil, false, err
	}

	var (
		address          []byte
		pubKeyMsg        []byte
		votingPower      *int64
		proposerPriority *int64
		pubKeyBytes      []byte
		pubKeyType       string
		others           []protoField
	)

	for _, f := range fields {
		switch f.num {
		case 1:
			if f.wire != wireBytes {
				return nil, false, fmt.Errorf("address wire type %d", f.wire)
			}
			address = f.data
		case 2:
			if f.wire != wireBytes {
				return nil, false, fmt.Errorf("pub_key wire type %d", f.wire)
			}
			pubKeyMsg = f.data
		case 3:
			if f.wire != wireVarint {
				return nil, false, fmt.Errorf("voting_power wire type %d", f.wire)
			}
			v := int64(f.varint)
			votingPower = &v
		case 4:
			if f.wire != wireVarint {
				return nil, false, fmt.Errorf("proposer_priority wire type %d", f.wire)
			}
			v := int64(f.varint)
			proposerPriority = &v
		case 5:
			if f.wire != wireBytes {
				return nil, false, fmt.Errorf("pub_key_bytes wire type %d", f.wire)
			}
			pubKeyBytes = f.data
		case 6:
			if f.wire != wireBytes {
				return nil, false, fmt.Errorf("pub_key_type wire type %d", f.wire)
			}
			pubKeyType = string(f.data)
		default:
			others = append(others, f)
		}
	}

	// Already v0.38-shaped: nested pub_key present and no v1 fields.
	if len(pubKeyMsg) > 0 && len(pubKeyBytes) == 0 && pubKeyType == "" {
		return value, false, nil
	}

	if len(pubKeyMsg) == 0 {
		if len(pubKeyBytes) == 0 {
			return nil, false, fmt.Errorf("validator missing both pub_key and pub_key_bytes")
		}
		if pubKeyType != "" && pubKeyType != "ed25519" {
			return nil, false, fmt.Errorf("unsupported pub_key_type %q", pubKeyType)
		}
		// PublicKey oneof: field 1 = ed25519 bytes
		pubKeyMsg = encodeMessage([]protoField{{
			num:  1,
			wire: wireBytes,
			data: pubKeyBytes,
		}})
	}

	// Emit v0.38 Validator: fields 1–4 only (drop 5/6).
	out := make([]protoField, 0, 4+len(others))
	if address != nil {
		out = append(out, protoField{num: 1, wire: wireBytes, data: address})
	}
	out = append(out, protoField{num: 2, wire: wireBytes, data: pubKeyMsg})
	if votingPower != nil {
		out = append(out, protoField{num: 3, wire: wireVarint, varint: uint64(*votingPower)})
	}
	if proposerPriority != nil {
		out = append(out, protoField{num: 4, wire: wireVarint, varint: uint64(*proposerPriority)})
	}
	out = append(out, others...)
	return encodeMessage(out), true, nil
}

func migrateConsensusParams(value []byte) ([]byte, error) {
	// v1 ConsensusParams adds:
	//  5 abci (deprecated)
	//  6 synchrony
	//  7 feature (vote_extensions_enable_height, pbts_enable_height as Int64Value)
	// v0.38 ConsensusParams uses field 5 ABCIParams with vote_extensions_enable_height.
	//
	// Strategy: keep fields 1–5; drop 6/7; if abci (5) is empty and feature has
	// vote_extensions_enable_height, project it into abci field 5.
	if len(value) == 0 {
		return value, nil
	}
	fields, err := parseMessage(value)
	if err != nil {
		return nil, err
	}

	var (
		out        []protoField
		hasABCI    bool
		abciMsg    []byte
		featureMsg []byte
		voteExtH   *int64
	)

	for _, f := range fields {
		switch f.num {
		case 5:
			hasABCI = true
			abciMsg = f.data
			out = append(out, f)
		case 6:
			// Drop synchrony for v0.38 layout (unknown / unused by D1A).
			continue
		case 7:
			featureMsg = f.data
			// Parse feature but do not re-emit.
			continue
		default:
			out = append(out, f)
		}
	}

	if len(featureMsg) > 0 {
		ff, err := parseMessage(featureMsg)
		if err != nil {
			return nil, fmt.Errorf("feature params: %w", err)
		}
		for _, f := range ff {
			// FeatureParams.vote_extensions_enable_height = 1 (google.protobuf.Int64Value)
			if f.num == 1 && f.wire == wireBytes {
				v, ok, err := parseInt64Value(f.data)
				if err != nil {
					return nil, err
				}
				if ok {
					voteExtH = &v
				}
			}
		}
	}

	// Ensure ABCIParams carries vote_extensions_enable_height when feature projected it
	// and abci was empty or missing the field.
	if voteExtH != nil {
		need := !hasABCI || !abciHasVoteExt(abciMsg)
		if need {
			abciOut := encodeMessage([]protoField{{
				num:    1,
				wire:   wireVarint,
				varint: uint64(*voteExtH),
			}})
			// Replace or append field 5.
			replaced := false
			for i := range out {
				if out[i].num == 5 {
					out[i] = protoField{num: 5, wire: wireBytes, data: abciOut}
					replaced = true
					break
				}
			}
			if !replaced {
				out = append(out, protoField{num: 5, wire: wireBytes, data: abciOut})
			}
		}
	}

	return encodeMessage(out), nil
}

func abciHasVoteExt(msg []byte) bool {
	if len(msg) == 0 {
		return false
	}
	fields, err := parseMessage(msg)
	if err != nil {
		return false
	}
	for _, f := range fields {
		if f.num == 1 {
			return true
		}
	}
	return false
}

func parseInt64Value(msg []byte) (int64, bool, error) {
	// google.protobuf.Int64Value { int64 value = 1; }
	if len(msg) == 0 {
		return 0, false, nil
	}
	fields, err := parseMessage(msg)
	if err != nil {
		return 0, false, err
	}
	for _, f := range fields {
		if f.num == 1 && f.wire == wireVarint {
			return int64(f.varint), true, nil
		}
	}
	return 0, false, nil
}

// ---- minimal protobuf wire helpers ----

const (
	wireVarint = 0
	wireBytes  = 2
)

type protoField struct {
	num    int
	wire   int
	data   []byte
	varint uint64
}

func parseMessage(b []byte) ([]protoField, error) {
	var fields []protoField
	i := 0
	for i < len(b) {
		key, n := binary.Uvarint(b[i:])
		if n <= 0 {
			return nil, fmt.Errorf("bad tag at offset %d", i)
		}
		i += n
		num := int(key >> 3)
		wire := int(key & 7)
		if num == 0 {
			return nil, fmt.Errorf("illegal field number 0")
		}
		switch wire {
		case wireVarint:
			v, n := binary.Uvarint(b[i:])
			if n <= 0 {
				return nil, fmt.Errorf("bad varint field %d", num)
			}
			i += n
			fields = append(fields, protoField{num: num, wire: wireVarint, varint: v})
		case wireBytes:
			l, n := binary.Uvarint(b[i:])
			if n <= 0 {
				return nil, fmt.Errorf("bad length field %d", num)
			}
			i += n
			if int(l) < 0 || i+int(l) > len(b) {
				return nil, fmt.Errorf("truncated bytes field %d", num)
			}
			data := make([]byte, int(l))
			copy(data, b[i:i+int(l)])
			i += int(l)
			fields = append(fields, protoField{num: num, wire: wireBytes, data: data})
		case 1: // 64-bit
			if i+8 > len(b) {
				return nil, fmt.Errorf("truncated fixed64 field %d", num)
			}
			data := make([]byte, 8)
			copy(data, b[i:i+8])
			i += 8
			fields = append(fields, protoField{num: num, wire: 1, data: data})
		case 5: // 32-bit
			if i+4 > len(b) {
				return nil, fmt.Errorf("truncated fixed32 field %d", num)
			}
			data := make([]byte, 4)
			copy(data, b[i:i+4])
			i += 4
			fields = append(fields, protoField{num: num, wire: 5, data: data})
		default:
			return nil, fmt.Errorf("unsupported wire type %d for field %d", wire, num)
		}
	}
	return fields, nil
}

func encodeMessage(fields []protoField) []byte {
	// size estimate
	size := 0
	for _, f := range fields {
		size += 1 + 10 // tag + room
		switch f.wire {
		case wireVarint:
			size += uvarintSize(f.varint)
		case wireBytes:
			size += uvarintSize(uint64(len(f.data))) + len(f.data)
		case 1:
			size += 8
		case 5:
			size += 4
		}
	}
	out := make([]byte, 0, size)
	for _, f := range fields {
		tag := uint64(f.num<<3 | f.wire)
		out = appendUvarint(out, tag)
		switch f.wire {
		case wireVarint:
			out = appendUvarint(out, f.varint)
		case wireBytes:
			out = appendUvarint(out, uint64(len(f.data)))
			out = append(out, f.data...)
		case 1, 5:
			out = append(out, f.data...)
		}
	}
	return out
}

func appendUvarint(b []byte, v uint64) []byte {
	var buf [10]byte
	n := binary.PutUvarint(buf[:], v)
	return append(b, buf[:n]...)
}

func uvarintSize(v uint64) int {
	var buf [10]byte
	return binary.PutUvarint(buf[:], v)
}

func bytesEqual(a, b []byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
