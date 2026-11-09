package aennode

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

const (
	stoppedEvidenceSchema             = "agng-aen-d1a-stopped-checkpoint-v1"
	stoppedEvidenceKind               = "agng.aen.d1a.stopped-checkpoint.v1"
	stoppedEvidenceStatus             = "STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING"
	stoppedEvidenceAuthority          = "NONE"
	stoppedTransactionAuthority       = "DISABLED"
	maxStoppedEvidenceBytes           = 4 << 10
	maxJSONSafeInteger          int64 = 9_007_199_254_740_991
)

type stoppedCheckpoint struct {
	Height          int64  `json:"height"`
	BlockHashSHA256 string `json:"blockHashSha256"`
	AppHashSHA256   string `json:"appHashSha256"`
}

type stoppedSigningHRS struct {
	Height int64 `json:"height"`
	Round  int32 `json:"round"`
	Step   int8  `json:"step"`
}

type stoppedNodeState struct {
	Checkpoint stoppedCheckpoint
	SigningHRS stoppedSigningHRS
}

type stoppedEvidenceIdentity struct {
	ProcessPID                          int
	ProcessIdentitySHA256               string
	ActivationNonceSHA256               string
	CapsuleSHA256                       string
	RuntimeInstanceID                   string
	ChainID                             string
	GenesisSHA256                       string
	GenesisAppHashSHA256                string
	ConsensusPublicKeyFingerprintSHA256 string
}

type stoppedEvidenceMessage struct {
	SchemaVersion                       string            `json:"schemaVersion"`
	Kind                                string            `json:"kind"`
	Status                              string            `json:"status"`
	ProcessPID                          int               `json:"processPid"`
	ProcessIdentitySHA256               string            `json:"processIdentitySha256"`
	ActivationNonceSHA256               string            `json:"activationNonceSha256"`
	CapsuleSHA256                       string            `json:"capsuleSha256"`
	RuntimeInstanceID                   string            `json:"runtimeInstanceId"`
	ChainID                             string            `json:"chainId"`
	GenesisSHA256                       string            `json:"genesisSha256"`
	GenesisAppHashSHA256                string            `json:"genesisAppHashSha256"`
	ConsensusPublicKeyFingerprintSHA256 string            `json:"consensusPublicKeyFingerprintSha256"`
	Checkpoint                          stoppedCheckpoint `json:"checkpoint"`
	SigningHRS                          stoppedSigningHRS `json:"signingHrs"`
	TransactionAuthority                string            `json:"transactionAuthority"`
	StoppedEvidenceAuthority            string            `json:"stoppedEvidenceAuthority"`
	ActivationAuthority                 string            `json:"activationAuthority"`
}

func marshalStoppedEvidence(identity stoppedEvidenceIdentity, state stoppedNodeState) ([]byte, error) {
	if identity.ProcessPID != os.Getpid() || identity.ChainID != app.CanonicalChainID {
		return nil, fmt.Errorf("%w: stopped evidence process or chain identity is invalid", ErrUnsafeNodeConfig)
	}
	for _, value := range []string{
		identity.ProcessIdentitySHA256,
		identity.ActivationNonceSHA256,
		identity.CapsuleSHA256,
		identity.RuntimeInstanceID,
		identity.GenesisSHA256,
		identity.GenesisAppHashSHA256,
		identity.ConsensusPublicKeyFingerprintSHA256,
	} {
		if validateLowerSHA256(value) != nil {
			return nil, fmt.Errorf("%w: stopped evidence digest identity is invalid", ErrUnsafeNodeConfig)
		}
	}
	checkpoint := state.Checkpoint
	if checkpoint.Height < 0 || checkpoint.Height > maxJSONSafeInteger || validateLowerSHA256(checkpoint.BlockHashSHA256) != nil || validateLowerSHA256(checkpoint.AppHashSHA256) != nil {
		return nil, fmt.Errorf("%w: stopped durable checkpoint is invalid", ErrUnsafeNodeConfig)
	}
	hrs := state.SigningHRS
	zeroCheckpoint := checkpoint.Height == 0 &&
		checkpoint.BlockHashSHA256 == strings.Repeat("0", sha256.Size*2) &&
		checkpoint.AppHashSHA256 == identity.GenesisAppHashSHA256
	validInitialState := zeroCheckpoint &&
		hrs.Height == 0 && hrs.Round == 0 && hrs.Step == 0
	validGenesisSigningAhead := zeroCheckpoint &&
		hrs.Height == 1 && hrs.Round >= 0 && hrs.Step >= 1 && hrs.Step <= 3
	validCommittedHeight := checkpoint.Height > 0 && hrs.Height == checkpoint.Height &&
		hrs.Round >= 0 && hrs.Step == 3
	validNextHeight := checkpoint.Height > 0 && checkpoint.Height < maxJSONSafeInteger &&
		hrs.Height == checkpoint.Height+1 && hrs.Round >= 0 && hrs.Step >= 1 && hrs.Step <= 3
	if !validInitialState && !validGenesisSigningAhead && !validCommittedHeight && !validNextHeight {
		return nil, fmt.Errorf("%w: stopped durable signing HRS is invalid or stale", ErrUnsafeNodeConfig)
	}
	message := stoppedEvidenceMessage{
		SchemaVersion:                       stoppedEvidenceSchema,
		Kind:                                stoppedEvidenceKind,
		Status:                              stoppedEvidenceStatus,
		ProcessPID:                          identity.ProcessPID,
		ProcessIdentitySHA256:               identity.ProcessIdentitySHA256,
		ActivationNonceSHA256:               identity.ActivationNonceSHA256,
		CapsuleSHA256:                       identity.CapsuleSHA256,
		RuntimeInstanceID:                   identity.RuntimeInstanceID,
		ChainID:                             identity.ChainID,
		GenesisSHA256:                       identity.GenesisSHA256,
		GenesisAppHashSHA256:                identity.GenesisAppHashSHA256,
		ConsensusPublicKeyFingerprintSHA256: identity.ConsensusPublicKeyFingerprintSHA256,
		Checkpoint:                          checkpoint,
		SigningHRS:                          hrs,
		TransactionAuthority:                stoppedTransactionAuthority,
		StoppedEvidenceAuthority:            stoppedEvidenceAuthority,
		ActivationAuthority:                 "NONE",
	}
	body, err := json.Marshal(message)
	if err != nil || len(body)+1 > maxStoppedEvidenceBytes {
		return nil, fmt.Errorf("%w: stopped evidence cannot be encoded within its fixed bound", ErrUnsafeNodeConfig)
	}
	return body, nil
}

func stoppedNodeStateFromDurableValues(
	checkpointHeight int64,
	blockHash []byte,
	appHash []byte,
	signingHeight int64,
	signingRound int32,
	signingStep int8,
) (stoppedNodeState, error) {
	if len(blockHash) != sha256.Size || len(appHash) != sha256.Size {
		return stoppedNodeState{}, fmt.Errorf("%w: stopped checkpoint hashes are invalid", ErrUnsafeNodeConfig)
	}
	state := stoppedNodeState{
		Checkpoint: stoppedCheckpoint{
			Height:          checkpointHeight,
			BlockHashSHA256: hex.EncodeToString(blockHash),
			AppHashSHA256:   hex.EncodeToString(appHash),
		},
		SigningHRS: stoppedSigningHRS{
			Height: signingHeight,
			Round:  signingRound,
			Step:   signingStep,
		},
	}
	return state, nil
}
