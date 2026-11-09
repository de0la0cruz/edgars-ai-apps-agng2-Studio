package aennode

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"sync"
	"time"

	cmtproto "github.com/cometbft/cometbft/api/cometbft/types/v1"
	cmtcrypto "github.com/cometbft/cometbft/crypto"
	cmtjson "github.com/cometbft/cometbft/libs/json"
	"github.com/cometbft/cometbft/libs/protoio"
	"github.com/cometbft/cometbft/privval"
	cmtTypes "github.com/cometbft/cometbft/types"
	cmttime "github.com/cometbft/cometbft/types/time"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/internal/securefile"
)

const (
	signingStepPropose   int8 = 1
	signingStepPrevote   int8 = 2
	signingStepPrecommit int8 = 3
)

// durablePrivValidator is the only validator implementation admitted to the
// in-process node. It owns an in-memory Ed25519 key and serializes every HRS
// transition. A new signature is exposed only after descriptor-relative,
// file-synced, directory-synced state has been reopened and verified exactly.
type durablePrivValidator struct {
	mu        sync.Mutex
	private   cmtcrypto.PrivKey
	public    cmtcrypto.PubKey
	state     privval.FilePVLastSignState
	stateRoot *os.Root
	stateName string
	poisoned  bool
}

func newDurablePrivValidator(key privval.FilePVKey, state privval.FilePVLastSignState, stateRoot *os.Root, stateName string) (*durablePrivValidator, error) {
	if key.PrivKey == nil || key.PubKey == nil || stateRoot == nil || stateName == "" {
		return nil, fmt.Errorf("%w: durable validator dependencies are incomplete", ErrUnsafeNodeConfig)
	}
	if err := securefile.ValidateDirectory(stateRoot); err != nil {
		return nil, fmt.Errorf("%w: durable validator state directory: %v", ErrUnsafeNodeConfig, err)
	}
	return &durablePrivValidator{
		private:   key.PrivKey,
		public:    key.PubKey,
		state:     cloneSigningState(state),
		stateRoot: stateRoot,
		stateName: stateName,
	}, nil
}

func (validator *durablePrivValidator) GetPubKey() (cmtcrypto.PubKey, error) {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	if validator.poisoned {
		return nil, errors.New("durable validator is fail-closed after a persistence failure")
	}
	return validator.public, nil
}

func (validator *durablePrivValidator) SignVote(chainID string, vote *cmtproto.Vote, signExtension bool) error {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	if validator.poisoned {
		return errors.New("durable validator is fail-closed after a persistence failure")
	}
	if chainID != app.CanonicalChainID || vote == nil {
		return errors.New("refusing vote outside the canonical D1A identity")
	}
	if signExtension || len(vote.Extension) != 0 || len(vote.ExtensionSignature) != 0 {
		return errors.New("vote-extension signing is disabled in AEN D1A")
	}
	step, err := voteSigningStep(vote.Type)
	if err != nil {
		return err
	}
	sameHRS, err := validator.state.CheckHRS(vote.Height, vote.Round, step)
	if err != nil {
		return err
	}
	signBytes := cmtTypes.VoteSignBytes(chainID, vote)

	if sameHRS {
		switch {
		case bytes.Equal(signBytes, validator.state.SignBytes):
			vote.Signature = bytes.Clone(validator.state.Signature)
		default:
			timestamp, differsOnlyByTimestamp, err := votesOnlyDifferByTimestamp(validator.state.SignBytes, signBytes)
			if err != nil {
				return err
			}
			if !differsOnlyByTimestamp {
				return errors.New("conflicting vote data for an already-signed HRS")
			}
			vote.Timestamp = timestamp
			vote.Signature = bytes.Clone(validator.state.Signature)
		}
		return nil
	}

	signature, err := validator.private.Sign(signBytes)
	if err != nil {
		return err
	}
	candidate := privval.FilePVLastSignState{
		Height: vote.Height, Round: vote.Round, Step: step,
		Signature: bytes.Clone(signature), SignBytes: bytes.Clone(signBytes),
	}
	if err := validator.persist(candidate); err != nil {
		validator.poisoned = true
		return err
	}
	validator.state = cloneSigningState(candidate)
	vote.Signature = bytes.Clone(signature)
	return nil
}

func (validator *durablePrivValidator) SignProposal(chainID string, proposal *cmtproto.Proposal) error {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	if validator.poisoned {
		return errors.New("durable validator is fail-closed after a persistence failure")
	}
	if chainID != app.CanonicalChainID || proposal == nil || proposal.Type != cmtproto.ProposalType {
		return errors.New("refusing proposal outside the canonical D1A identity")
	}
	sameHRS, err := validator.state.CheckHRS(proposal.Height, proposal.Round, signingStepPropose)
	if err != nil {
		return err
	}
	signBytes := cmtTypes.ProposalSignBytes(chainID, proposal)
	if sameHRS {
		switch {
		case bytes.Equal(signBytes, validator.state.SignBytes):
			proposal.Signature = bytes.Clone(validator.state.Signature)
		default:
			timestamp, differsOnlyByTimestamp, err := proposalsOnlyDifferByTimestamp(validator.state.SignBytes, signBytes)
			if err != nil {
				return err
			}
			if !differsOnlyByTimestamp {
				return errors.New("conflicting proposal data for an already-signed HRS")
			}
			proposal.Timestamp = timestamp
			proposal.Signature = bytes.Clone(validator.state.Signature)
		}
		return nil
	}

	signature, err := validator.private.Sign(signBytes)
	if err != nil {
		return err
	}
	candidate := privval.FilePVLastSignState{
		Height: proposal.Height, Round: proposal.Round, Step: signingStepPropose,
		Signature: bytes.Clone(signature), SignBytes: bytes.Clone(signBytes),
	}
	if err := validator.persist(candidate); err != nil {
		validator.poisoned = true
		return err
	}
	validator.state = cloneSigningState(candidate)
	proposal.Signature = bytes.Clone(signature)
	return nil
}

// SignBytes is deliberately unavailable: D1A admits only the protocol-bound
// vote and proposal signing domains persisted through the HRS state machine.
func (*durablePrivValidator) SignBytes([]byte) ([]byte, error) {
	return nil, ErrArbitrarySigningDisabled
}

func (validator *durablePrivValidator) persist(candidate privval.FilePVLastSignState) error {
	body, err := cmtjson.MarshalIndent(candidate, "", "  ")
	if err != nil {
		return fmt.Errorf("encode durable validator state: %w", err)
	}
	if int64(len(body)) > maxSigningStateBytes {
		return errors.New("durable validator state exceeds its byte limit")
	}
	if err := securefile.AtomicWritePrivate(validator.stateRoot, validator.stateName, body, maxSigningStateBytes); err != nil {
		return fmt.Errorf("persist durable validator state: %w", err)
	}
	actual, _, err := securefile.ReadPrivate(validator.stateRoot, validator.stateName, maxSigningStateBytes)
	if err != nil || !bytes.Equal(actual, body) {
		return errors.New("durable validator state failed exact content recheck")
	}
	parsed, err := parseBoundSigningState(actual)
	if err != nil {
		return fmt.Errorf("durable validator state failed structural recheck: %w", err)
	}
	if err := validateSigningStateProof(parsed, validator.public); err != nil {
		return fmt.Errorf("durable validator state failed signature/HRS recheck: %w", err)
	}
	if !sameSigningState(parsed, candidate) {
		return errors.New("durable validator state failed exact HRS/content recheck")
	}
	return nil
}

func (validator *durablePrivValidator) stoppedSigningHRS() (stoppedSigningHRS, error) {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	if validator.poisoned {
		return stoppedSigningHRS{}, errors.New("durable validator is fail-closed after a persistence failure")
	}
	body, _, err := securefile.ReadPrivate(
		validator.stateRoot,
		validator.stateName,
		maxSigningStateBytes,
	)
	if err != nil {
		return stoppedSigningHRS{}, fmt.Errorf("read stopped durable validator state: %w", err)
	}
	parsed, err := parseBoundSigningState(body)
	if err != nil {
		return stoppedSigningHRS{}, fmt.Errorf("parse stopped durable validator state: %w", err)
	}
	if err := validateSigningStateProof(parsed, validator.public); err != nil {
		return stoppedSigningHRS{}, fmt.Errorf("verify stopped durable validator state: %w", err)
	}
	if !sameSigningState(parsed, validator.state) {
		return stoppedSigningHRS{}, errors.New("stopped durable validator state differs from retained HRS")
	}
	return stoppedSigningHRS{
		Height: parsed.Height,
		Round:  parsed.Round,
		Step:   parsed.Step,
	}, nil
}

func voteSigningStep(voteType cmtproto.SignedMsgType) (int8, error) {
	switch voteType {
	case cmtproto.PrevoteType:
		return signingStepPrevote, nil
	case cmtproto.PrecommitType:
		return signingStepPrecommit, nil
	default:
		return 0, errors.New("refusing unknown vote type")
	}
}

func cloneSigningState(state privval.FilePVLastSignState) privval.FilePVLastSignState {
	return privval.FilePVLastSignState{
		Height: state.Height, Round: state.Round, Step: state.Step,
		Signature: bytes.Clone(state.Signature), SignBytes: bytes.Clone(state.SignBytes),
	}
}

func sameSigningState(left, right privval.FilePVLastSignState) bool {
	return left.Height == right.Height && left.Round == right.Round && left.Step == right.Step &&
		bytes.Equal(left.Signature, right.Signature) && bytes.Equal(left.SignBytes, right.SignBytes)
}

func votesOnlyDifferByTimestamp(lastSignBytes, newSignBytes []byte) (time.Time, bool, error) {
	var lastVote, newVote cmtproto.CanonicalVote
	if err := protoio.UnmarshalDelimited(lastSignBytes, &lastVote); err != nil {
		return time.Time{}, false, errors.New("durable vote sign bytes cannot be decoded")
	}
	if err := protoio.UnmarshalDelimited(newSignBytes, &newVote); err != nil {
		return time.Time{}, false, errors.New("new vote sign bytes cannot be decoded")
	}
	lastTime := lastVote.Timestamp
	now := cmttime.Now()
	lastVote.Timestamp = now
	newVote.Timestamp = now
	canonicalLast, err := protoio.MarshalDelimited(&lastVote)
	if err != nil {
		return time.Time{}, false, errors.New("durable vote sign bytes cannot be re-encoded")
	}
	canonicalNew, err := protoio.MarshalDelimited(&newVote)
	if err != nil {
		return time.Time{}, false, errors.New("new vote sign bytes cannot be re-encoded")
	}
	return lastTime, bytes.Equal(canonicalNew, canonicalLast), nil
}

func proposalsOnlyDifferByTimestamp(lastSignBytes, newSignBytes []byte) (time.Time, bool, error) {
	var lastProposal, newProposal cmtproto.CanonicalProposal
	if err := protoio.UnmarshalDelimited(lastSignBytes, &lastProposal); err != nil {
		return time.Time{}, false, errors.New("durable proposal sign bytes cannot be decoded")
	}
	if err := protoio.UnmarshalDelimited(newSignBytes, &newProposal); err != nil {
		return time.Time{}, false, errors.New("new proposal sign bytes cannot be decoded")
	}
	lastTime := lastProposal.Timestamp
	now := cmttime.Now()
	lastProposal.Timestamp = now
	newProposal.Timestamp = now
	canonicalLast, err := protoio.MarshalDelimited(&lastProposal)
	if err != nil {
		return time.Time{}, false, errors.New("durable proposal sign bytes cannot be re-encoded")
	}
	canonicalNew, err := protoio.MarshalDelimited(&newProposal)
	if err != nil {
		return time.Time{}, false, errors.New("new proposal sign bytes cannot be re-encoded")
	}
	return lastTime, bytes.Equal(canonicalNew, canonicalLast), nil
}

var _ cmtTypes.PrivValidator = (*durablePrivValidator)(nil)
