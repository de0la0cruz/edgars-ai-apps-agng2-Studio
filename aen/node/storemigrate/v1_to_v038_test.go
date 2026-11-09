package storemigrate

import (
	"bytes"
	"testing"

	"github.com/cometbft/cometbft/crypto/ed25519"
)

func TestMigrateValidatorWireV1ToV038(t *testing.T) {
	pub := ed25519.GenPrivKey().PubKey()
	v1 := v1ValidatorWire(pub.Address(), pub.Bytes())

	out, changed, err := migrateValidator(v1)
	if err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if !changed {
		t.Fatal("expected rewrite")
	}
	assertV038ValidatorWire(t, out, pub.Bytes())
}

func TestMigrateStateRewritesEveryPersistedValidatorSet(t *testing.T) {
	pub := ed25519.GenPrivKey().PubKey()
	validator := v1ValidatorWire(pub.Address(), pub.Bytes())
	validatorSet := encodeMessage([]protoField{
		{num: 1, wire: wireBytes, data: validator},
		{num: 2, wire: wireBytes, data: validator},
		{num: 3, wire: wireVarint, varint: 1},
	})
	state := encodeMessage([]protoField{
		{num: 1, wire: wireBytes, data: []byte("agng-aen-devnet-1")},
		{num: 2, wire: wireVarint, varint: 1},
		{num: 3, wire: wireVarint, varint: 42},
		{num: 6, wire: wireBytes, data: validatorSet},
		{num: 7, wire: wireBytes, data: validatorSet},
		{num: 8, wire: wireBytes, data: validatorSet},
		{num: 11, wire: wireBytes, data: []byte{1, 2, 3}},
	})

	migrated, touched, err := migrateState(state)
	if err != nil {
		t.Fatalf("migrateState: %v", err)
	}
	if touched != 6 {
		t.Fatalf("validators rewritten = %d, want 6", touched)
	}

	fields, err := parseMessage(migrated)
	if err != nil {
		t.Fatal(err)
	}
	seenSets := 0
	for _, field := range fields {
		if field.num != 6 && field.num != 7 && field.num != 8 {
			continue
		}
		seenSets++
		setFields, err := parseMessage(field.data)
		if err != nil {
			t.Fatal(err)
		}
		seenValidators := 0
		for _, setField := range setFields {
			if setField.num == 1 || setField.num == 2 {
				seenValidators++
				assertV038ValidatorWire(t, setField.data, pub.Bytes())
			}
		}
		if seenValidators != 2 {
			t.Fatalf("set validators = %d, want 2", seenValidators)
		}
	}
	if seenSets != 3 {
		t.Fatalf("state validator sets = %d, want 3", seenSets)
	}
}

func TestMigrateConsensusParamsProjectsFeatureVoteExtensionHeight(t *testing.T) {
	feature := encodeMessage([]protoField{{
		num:  1,
		wire: wireBytes,
		data: encodeMessage([]protoField{{num: 1, wire: wireVarint, varint: 17}}),
	}})
	v1 := encodeMessage([]protoField{
		{num: 1, wire: wireBytes, data: []byte{0x08, 0x01}},
		{num: 6, wire: wireBytes, data: []byte{0x08, 0x01}},
		{num: 7, wire: wireBytes, data: feature},
	})

	out, err := migrateConsensusParams(v1)
	if err != nil {
		t.Fatal(err)
	}
	fields, err := parseMessage(out)
	if err != nil {
		t.Fatal(err)
	}
	var abci []byte
	for _, field := range fields {
		if field.num == 6 || field.num == 7 {
			t.Fatalf("v1-only consensus field %d survived migration", field.num)
		}
		if field.num == 5 {
			abci = field.data
		}
	}
	if !abciHasVoteExt(abci) {
		t.Fatal("projected ABCI vote-extension height is absent")
	}
	abciFields, err := parseMessage(abci)
	if err != nil {
		t.Fatal(err)
	}
	if len(abciFields) != 1 || abciFields[0].num != 1 || abciFields[0].varint != 17 {
		t.Fatalf("unexpected projected ABCI params: %#v", abciFields)
	}
}

func v1ValidatorWire(address, publicKey []byte) []byte {
	return encodeMessage([]protoField{
		{num: 1, wire: wireBytes, data: bytes.Clone(address)},
		{num: 3, wire: wireVarint, varint: 1},
		{num: 4, wire: wireVarint, varint: 0},
		{num: 5, wire: wireBytes, data: bytes.Clone(publicKey)},
		{num: 6, wire: wireBytes, data: []byte("ed25519")},
	})
}

func assertV038ValidatorWire(t *testing.T, body, expectedPublicKey []byte) {
	t.Helper()
	fields, err := parseMessage(body)
	if err != nil {
		t.Fatal(err)
	}
	var nestedPublicKey []byte
	for _, field := range fields {
		switch field.num {
		case 2:
			nested, err := parseMessage(field.data)
			if err != nil {
				t.Fatal(err)
			}
			for _, keyField := range nested {
				if keyField.num == 1 && keyField.wire == wireBytes {
					nestedPublicKey = keyField.data
				}
			}
		case 5, 6:
			t.Fatalf("v1 validator field %d survived migration", field.num)
		}
	}
	if !bytes.Equal(nestedPublicKey, expectedPublicKey) {
		t.Fatal("nested v0.38 public key mismatch")
	}
}
