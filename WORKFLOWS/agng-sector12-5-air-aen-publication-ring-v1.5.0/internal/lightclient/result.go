package lightclient

import (
	"encoding/hex"
	"fmt"

	"github.com/cometbft/cometbft/types"
)

type HeaderEvidence struct {
	DomainID           string `json:"domainId"`
	Role               string `json:"role"`
	Height             int64  `json:"height"`
	BlockHash          string `json:"blockHash"`
	AppHash            string `json:"appHash"`
	ValidatorsHash     string `json:"validatorsHash"`
	NextValidatorsHash string `json:"nextValidatorsHash"`
}

type Result struct {
	SchemaVersion          string               `json:"schemaVersion"`
	DocumentClass          string               `json:"documentClass"`
	Status                 string               `json:"status"`
	AdapterNonce           string               `json:"adapterNonce"`
	AdapterInputSHA256     string               `json:"adapterInputSha256"`
	Chain                  ChainIdentity        `json:"chain"`
	Checkpoint             TrustedCheckpoint    `json:"checkpoint"`
	TargetHeight           int64                `json:"targetHeight"`
	CompleteLightClient    bool                 `json:"completeLightClient"`
	ProductInclusionProven bool                 `json:"productInclusionProven"`
	Gate4Pass              bool                 `json:"gate4Pass"`
	Green                  bool                 `json:"green"`
	Live                   bool                 `json:"live"`
	TrustingPeriodSeconds  int64                `json:"trustingPeriodSeconds"`
	PolicySHA256           string               `json:"policySha256"`
	WitnessResponseCount   int                  `json:"witnessResponseCount"`
	TrustedHeight          int64                `json:"trustedHeight"`
	Target                 *HeaderEvidence      `json:"target"`
	Witnesses              []HeaderEvidence     `json:"witnesses"`
	ProviderDiagnostics    []ProviderDiagnostic `json:"providerDiagnostics"`
	ErrorCode              *string              `json:"errorCode"`
}

func failedResult(request VerifyRequest, policySHA256 string, code string) Result {
	return Result{
		SchemaVersion:         "1.0",
		DocumentClass:         "SECTOR12_5_COMPLETE_LIGHT_CLIENT_RESULT",
		Status:                "COMPLETE_LIGHT_CLIENT_VERIFICATION_FAILED_CLOSED",
		AdapterNonce:          request.AdapterNonce,
		AdapterInputSHA256:    request.AdapterInputSHA256,
		Chain:                 request.Chain,
		Checkpoint:            request.Checkpoint,
		TargetHeight:          request.TargetHeight,
		TrustingPeriodSeconds: TrustingPeriodSeconds,
		PolicySHA256:          policySHA256,
		TrustedHeight:         request.Checkpoint.Height,
		Witnesses:             []HeaderEvidence{},
		ProviderDiagnostics:   []ProviderDiagnostic{},
		ErrorCode:             &code,
	}
}

func successfulResult(request VerifyRequest, policySHA256 string, target HeaderEvidence, witnesses []HeaderEvidence) Result {
	return Result{
		SchemaVersion:         "1.0",
		DocumentClass:         "SECTOR12_5_COMPLETE_LIGHT_CLIENT_RESULT",
		Status:                "COMPLETE_LIGHT_CLIENT_CRYPTOGRAPHICALLY_VERIFIED_EXECUTION",
		AdapterNonce:          request.AdapterNonce,
		AdapterInputSHA256:    request.AdapterInputSHA256,
		Chain:                 request.Chain,
		Checkpoint:            request.Checkpoint,
		TargetHeight:          request.TargetHeight,
		CompleteLightClient:   true,
		TrustingPeriodSeconds: TrustingPeriodSeconds,
		PolicySHA256:          policySHA256,
		WitnessResponseCount:  len(witnesses),
		TrustedHeight:         request.Checkpoint.Height,
		Target:                &target,
		Witnesses:             witnesses,
		ProviderDiagnostics:   []ProviderDiagnostic{},
		ErrorCode:             nil,
	}
}

func evidenceFromLightBlock(block *types.LightBlock, gateway Gateway) (HeaderEvidence, error) {
	if block == nil || block.SignedHeader == nil || block.Header == nil {
		return HeaderEvidence{}, fmt.Errorf("missing light block header")
	}
	return HeaderEvidence{
		DomainID:           gateway.DomainID,
		Role:               gateway.Role,
		Height:             block.Height,
		BlockHash:          hex.EncodeToString(block.Header.Hash()),
		AppHash:            hex.EncodeToString(block.Header.AppHash),
		ValidatorsHash:     hex.EncodeToString(block.Header.ValidatorsHash),
		NextValidatorsHash: hex.EncodeToString(block.Header.NextValidatorsHash),
	}, nil
}
