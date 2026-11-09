package lightclient

import (
	"encoding/hex"
	"fmt"

	"github.com/cometbft/cometbft/types"
)

type HeaderEvidence struct {
	Height             int64  `json:"height"`
	BlockHash          string `json:"blockHash"`
	AppHash            string `json:"appHash"`
	ValidatorsHash     string `json:"validatorsHash"`
	NextValidatorsHash string `json:"nextValidatorsHash"`
}

type Result struct {
	SchemaVersion          string           `json:"schemaVersion"`
	DocumentClass          string           `json:"documentClass"`
	Status                 string           `json:"status"`
	CompleteLightClient    bool             `json:"completeLightClient"`
	ProductInclusionProven bool             `json:"productInclusionProven"`
	Gate4Pass              bool             `json:"gate4Pass"`
	Green                  bool             `json:"green"`
	Live                   bool             `json:"live"`
	TrustingPeriodSeconds  int64            `json:"trustingPeriodSeconds"`
	PolicySHA256           string           `json:"policySha256"`
	WitnessResponseCount   int              `json:"witnessResponseCount"`
	TrustedHeight          int64            `json:"trustedHeight"`
	Target                 *HeaderEvidence  `json:"target"`
	Witnesses              []HeaderEvidence `json:"witnesses"`
	ErrorCode              *string          `json:"errorCode"`
}

func failedResult(policySHA256 string, trustedHeight int64, code string) Result {
	return Result{
		SchemaVersion:         "1.0",
		DocumentClass:         "SECTOR12_5_COMPLETE_LIGHT_CLIENT_RESULT",
		Status:                "COMPLETE_LIGHT_CLIENT_VERIFICATION_FAILED_CLOSED",
		TrustingPeriodSeconds: TrustingPeriodSeconds,
		PolicySHA256:          policySHA256,
		TrustedHeight:         trustedHeight,
		Witnesses:             []HeaderEvidence{},
		ErrorCode:             &code,
	}
}

func successfulResult(policySHA256 string, trustedHeight int64, target HeaderEvidence, witnesses []HeaderEvidence) Result {
	return Result{
		SchemaVersion:         "1.0",
		DocumentClass:         "SECTOR12_5_COMPLETE_LIGHT_CLIENT_RESULT",
		Status:                "COMPLETE_LIGHT_CLIENT_VERIFIED_OFFLINE_EXECUTION",
		CompleteLightClient:   true,
		TrustingPeriodSeconds: TrustingPeriodSeconds,
		PolicySHA256:          policySHA256,
		WitnessResponseCount:  len(witnesses),
		TrustedHeight:         trustedHeight,
		Target:                &target,
		Witnesses:             witnesses,
		ErrorCode:             nil,
	}
}

func evidenceFromLightBlock(block *types.LightBlock) (HeaderEvidence, error) {
	if block == nil || block.SignedHeader == nil || block.Header == nil {
		return HeaderEvidence{}, fmt.Errorf("missing light block header")
	}
	return HeaderEvidence{
		Height:             block.Height,
		BlockHash:          hex.EncodeToString(block.Header.Hash()),
		AppHash:            hex.EncodeToString(block.Header.AppHash),
		ValidatorsHash:     hex.EncodeToString(block.Header.ValidatorsHash),
		NextValidatorsHash: hex.EncodeToString(block.Header.NextValidatorsHash),
	}, nil
}
