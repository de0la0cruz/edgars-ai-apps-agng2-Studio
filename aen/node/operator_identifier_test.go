package aennode

import (
	"encoding/json"
	"os"
	"testing"
)

type operatorIdentifierVectors struct {
	SchemaVersion int      `json:"schemaVersion"`
	Kind          string   `json:"kind"`
	Accepted      []string `json:"accepted"`
	Rejected      []string `json:"rejected"`
}

func TestOperatorIdentifierVectors(t *testing.T) {
	body, err := os.ReadFile("testdata/operator-identifiers.v1.json")
	if err != nil {
		t.Fatalf("read shared operator identifier vectors: %v", err)
	}
	var vectors operatorIdentifierVectors
	if err := json.Unmarshal(body, &vectors); err != nil {
		t.Fatalf("parse shared operator identifier vectors: %v", err)
	}
	if vectors.SchemaVersion != 1 || vectors.Kind != "agng.aen.operator-identifier-vectors.v1" || len(vectors.Accepted) == 0 || len(vectors.Rejected) == 0 {
		t.Fatal("shared operator identifier vector identity is invalid")
	}
	for _, value := range vectors.Accepted {
		if !validOperatorIdentifier(value) {
			t.Errorf("expected accepted operator identifier %q", value)
		}
	}
	for _, value := range vectors.Rejected {
		if validOperatorIdentifier(value) {
			t.Errorf("expected rejected operator identifier %q", value)
		}
	}
}
