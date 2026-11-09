package aennode

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/provision"
	"golang.org/x/sys/unix"
)

const (
	operatorGateFD             = 3
	operatorLifetimeFD         = 4
	operatorStoppedEvidenceFD  = 6
	operatorMessageMaxBytes    = 16 << 10
	operatorRoundTripTimeout   = 10 * time.Second
	operatorCapsuleSchema      = "agng-aen-d1a-activation-capsule-v2"
	operatorCapsuleKind        = "agng.aen.d1a.activation-capsule.v2"
	operatorCapsuleAuthority   = "INHERITED_OPERATOR_CHANNEL_ONLY"
	operatorGateRequestKind    = "agng.aen.d1a.signing-gate-request.v2"
	operatorGateResponseKind   = "agng.aen.d1a.signing-gate-response.v2"
	operatorGateStatusGranted  = "GRANTED"
	operatorGateStatusComplete = "COMPLETED"
	operatorGateStatusStopping = "STOPPING"
	operatorStoppedAckSchema   = "agng-aen-d1a-stopped-checkpoint-ack-v1"
	operatorStoppedAckKind     = "agng.aen.d1a.stopped-checkpoint-ack.v1"
	operatorStoppedAckStatus   = "STOPPED_EVIDENCE_ACCEPTED_NONAUTHORIZING"
)

type operatorActivationCapsule struct {
	SchemaVersion                       string `json:"schemaVersion"`
	Kind                                string `json:"kind"`
	RuntimeRoot                         string `json:"runtimeRoot"`
	RuntimeInstanceID                   string `json:"runtimeInstanceId"`
	RegistryID                          string `json:"registryId"`
	LeaseID                             string `json:"leaseId"`
	ChainID                             string `json:"chainId"`
	GenesisSHA256                       string `json:"genesisSha256"`
	GenesisAppHashSHA256                string `json:"genesisAppHashSha256"`
	CandidateIdentitySHA256             string `json:"candidateIdentitySha256"`
	SourceCommit                        string `json:"sourceCommit"`
	SourceTree                          string `json:"sourceTree"`
	BinarySHA256                        string `json:"binarySha256"`
	NodeKeySHA256                       string `json:"nodeKeySha256"`
	ValidatorKeySHA256                  string `json:"validatorKeySha256"`
	SigningStateSHA256                  string `json:"signingStateSha256"`
	ConsensusPublicKeyFingerprintSHA256 string `json:"consensusPublicKeyFingerprintSha256"`
	ProcessPID                          int    `json:"processPid"`
	ProcessIdentitySHA256               string `json:"processIdentitySha256"`
	Nonce                               string `json:"nonce"`
	ActivationAuthority                 string `json:"activationAuthority"`
}

type operatorGateRequest struct {
	SchemaVersion  int    `json:"schemaVersion"`
	Kind           string `json:"kind"`
	Phase          string `json:"phase"`
	Sequence       uint64 `json:"sequence"`
	CapsuleSHA256  string `json:"capsuleSha256"`
	OperationState string `json:"operationState"`
}

type operatorGateResponse struct {
	SchemaVersion int    `json:"schemaVersion"`
	Kind          string `json:"kind"`
	Status        string `json:"status"`
	Sequence      uint64 `json:"sequence"`
	CapsuleSHA256 string `json:"capsuleSha256"`
}

type operatorStoppedEvidenceAck struct {
	SchemaVersion          string `json:"schemaVersion"`
	Kind                   string `json:"kind"`
	Status                 string `json:"status"`
	CanonicalMessageSHA256 string `json:"canonicalMessageSha256"`
	ActivationAuthority    string `json:"activationAuthority"`
}

// RunFromInheritedOperator is the sole executable activation entry point. It
// accepts no path, digest, lease, key, or network input from argv or the
// environment. File descriptor 3 must be a private inherited duplex operator
// channel, descriptor 4 a private inherited lifetime channel, and descriptor 6
// a private duplex stopped-evidence channel. Closing the
// lifetime channel revokes the node. Every signature is bracketed by an exact
// begin/completed exchange on the operator channel. Descriptor 6 carries one
// bounded canonical STOPPED checkpoint only after the requested stop has been
// durably reread. The exact source half-closes its write direction and cannot
// exit cleanly until it reads one hash-bound supervisor ACK and EOF on FD6.
func RunFromInheritedOperator(ctx context.Context) error {
	gate := os.NewFile(operatorGateFD, "aen-operator-gate")
	lifetime := os.NewFile(operatorLifetimeFD, "aen-operator-lifetime")
	evidence := os.NewFile(operatorStoppedEvidenceFD, "aen-operator-stopped-evidence")
	if gate == nil || lifetime == nil || evidence == nil {
		return fmt.Errorf("%w: inherited operator descriptors are absent", ErrUnsafeNodeConfig)
	}
	defer gate.Close()
	defer lifetime.Close()
	defer evidence.Close()
	return runFromOperatorChannels(ctx, gate, lifetime, evidence)
}

func runFromOperatorChannels(ctx context.Context, gate *os.File, lifetime *os.File, evidence *os.File) error {
	if ctx == nil {
		return fmt.Errorf("%w: context is nil", ErrUnsafeNodeConfig)
	}
	if err := validateInheritedOperatorFile(gate, true); err != nil {
		return err
	}
	if err := validateInheritedOperatorFile(lifetime, false); err != nil {
		return err
	}
	if err := validateInheritedOperatorFile(evidence, true); err != nil {
		return err
	}
	sessionGate, err := duplicateOperatorFile(gate, "aen-operator-gate-session", true)
	if err != nil {
		return fmt.Errorf("%w: inherited operator gate cannot be retained", ErrUnsafeNodeConfig)
	}
	defer sessionGate.Close()
	sessionEvidence, err := duplicateOperatorFile(
		evidence,
		"aen-operator-stopped-evidence-session",
		true,
	)
	if err != nil {
		return fmt.Errorf("%w: inherited stopped evidence channel cannot be retained", ErrUnsafeNodeConfig)
	}
	defer sessionEvidence.Close()

	reader := bufio.NewReaderSize(sessionGate, operatorMessageMaxBytes)
	lease, err := newInheritedSigningLease(sessionGate, reader, lifetime, "")
	if err != nil {
		return fmt.Errorf("%w: inherited operator lifetime cannot be monitored", ErrUnsafeNodeConfig)
	}
	defer lease.close()
	capsuleBytes, err := readOperatorActivationLine(ctx, sessionGate, reader, lease.Done())
	if err != nil {
		return fmt.Errorf("%w: activation capsule is unavailable", ErrUnsafeNodeConfig)
	}
	capsule, err := parseOperatorCapsule(capsuleBytes)
	if err != nil {
		return err
	}
	capsuleDigest := sha256.Sum256(capsuleBytes)
	capsuleSHA256 := hex.EncodeToString(capsuleDigest[:])

	config, err := newLoopbackConfig(capsule.RuntimeRoot)
	if err != nil {
		return err
	}
	files := runtimeFiles{
		GenesisPath:      config.GenesisFile(),
		NodeKeyPath:      config.NodeKeyFile(),
		ValidatorKeyPath: config.PrivValidatorKeyFile(),
		SigningStatePath: config.PrivValidatorStateFile(),
	}
	binding, err := bindRuntimeFiles(capsule.RuntimeRoot, files, runtimeFileDigests{
		GenesisSHA256:      capsule.GenesisSHA256,
		NodeKeySHA256:      capsule.NodeKeySHA256,
		ValidatorKeySHA256: capsule.ValidatorKeySHA256,
		SigningStateSHA256: capsule.SigningStateSHA256,
	})
	if err != nil {
		return err
	}
	observedFingerprint, err := validateBoundRuntimeInstanceIdentity(binding, capsule.RuntimeInstanceID)
	if err != nil || observedFingerprint != capsule.ConsensusPublicKeyFingerprintSHA256 {
		binding.close()
		return fmt.Errorf("%w: activation capsule public identity does not match the bound runtime", ErrUnsafeNodeConfig)
	}
	boundGenesisAppHash := hex.EncodeToString(app.GenesisHash(
		capsule.ChainID,
		app.CanonicalInitialHeight,
		binding.canonicalAppState,
	))
	if boundGenesisAppHash != capsule.GenesisAppHashSHA256 {
		binding.close()
		return fmt.Errorf("%w: activation capsule genesis application hash does not match the bound runtime", ErrUnsafeNodeConfig)
	}

	lease.capsuleSHA256 = capsuleSHA256
	var stopped stoppedNodeState
	runError := runInProcessNodeWithStoppedState(ctx, binding, lease, &stopped)
	if runError != ErrOperatorRequestedStop {
		return runError
	}
	body, err := marshalStoppedEvidence(stoppedEvidenceIdentity{
		ProcessPID:                          capsule.ProcessPID,
		ProcessIdentitySHA256:               capsule.ProcessIdentitySHA256,
		ActivationNonceSHA256:               capsule.Nonce,
		CapsuleSHA256:                       capsuleSHA256,
		RuntimeInstanceID:                   capsule.RuntimeInstanceID,
		ChainID:                             capsule.ChainID,
		GenesisSHA256:                       capsule.GenesisSHA256,
		GenesisAppHashSHA256:                capsule.GenesisAppHashSHA256,
		ConsensusPublicKeyFingerprintSHA256: capsule.ConsensusPublicKeyFingerprintSHA256,
	}, stopped)
	if err != nil {
		return err
	}
	if err := exchangeStoppedEvidenceAck(sessionEvidence, body); err != nil {
		return err
	}
	return ErrOperatorRequestedStop
}

func exchangeStoppedEvidenceAck(evidence *os.File, body []byte) error {
	return exchangeStoppedEvidenceAckWithin(evidence, body, operatorRoundTripTimeout)
}

func exchangeStoppedEvidenceAckWithin(evidence *os.File, body []byte, timeout time.Duration) error {
	if evidence == nil || len(body) == 0 || len(body)+1 > maxStoppedEvidenceBytes || timeout <= 0 {
		return fmt.Errorf("%w: stopped evidence ACK exchange input is invalid", ErrUnsafeNodeConfig)
	}
	if err := evidence.SetDeadline(time.Now().Add(timeout)); err != nil {
		return fmt.Errorf("%w: stopped evidence channel deadline failed", ErrUnsafeNodeConfig)
	}
	defer evidence.SetDeadline(time.Time{})
	frame := append(bytes.Clone(body), '\n')
	if err := writeOperatorFrame(evidence, frame); err != nil {
		return fmt.Errorf("%w: stopped evidence could not be written", ErrUnsafeNodeConfig)
	}
	if err := shutdownOperatorWrite(evidence); err != nil {
		return fmt.Errorf("%w: stopped evidence write side could not be closed", ErrUnsafeNodeConfig)
	}
	reader := bufio.NewReaderSize(evidence, operatorMessageMaxBytes)
	ackBytes, err := readOperatorLine(reader)
	if err != nil {
		return fmt.Errorf("%w: stopped evidence ACK is unavailable", ErrUnsafeNodeConfig)
	}
	if _, err := reader.ReadByte(); !errors.Is(err, io.EOF) {
		return fmt.Errorf("%w: stopped evidence ACK is not the sole supervisor message", ErrUnsafeNodeConfig)
	}
	if err := requireExactJSONObjectKeys(ackBytes,
		[]string{"activationAuthority", "canonicalMessageSha256", "kind", "schemaVersion", "status"},
		[]string{"activationAuthority", "canonicalMessageSha256", "kind", "schemaVersion", "status"},
		"stopped evidence ACK"); err != nil {
		return err
	}
	var ack operatorStoppedEvidenceAck
	decoder := json.NewDecoder(bytes.NewReader(ackBytes))
	decoder.DisallowUnknownFields()
	digest := sha256.Sum256(body)
	if err := decoder.Decode(&ack); err != nil ||
		ack.SchemaVersion != operatorStoppedAckSchema ||
		ack.Kind != operatorStoppedAckKind ||
		ack.Status != operatorStoppedAckStatus ||
		ack.CanonicalMessageSHA256 != hex.EncodeToString(digest[:]) ||
		ack.ActivationAuthority != "NONE" {
		return fmt.Errorf("%w: stopped evidence ACK identity is invalid or replayed", ErrUnsafeNodeConfig)
	}
	return nil
}

func shutdownOperatorWrite(file *os.File) error {
	raw, err := file.SyscallConn()
	if err != nil {
		return err
	}
	var shutdownError error
	if err := raw.Control(func(descriptor uintptr) {
		shutdownError = unix.Shutdown(int(descriptor), unix.SHUT_WR)
	}); err != nil {
		return err
	}
	return shutdownError
}

// validateBoundRuntimeInstanceIdentity derives the public runtime identity only
// from the exact genesis bytes, validator public key, and node key retained by
// bindRuntimeFiles. A syntactically valid caller-selected identifier is never
// sufficient to activate the inherited runtime.
func validateBoundRuntimeInstanceIdentity(binding *runtimeBinding, expectedRuntimeInstanceID string) (string, error) {
	if binding == nil || binding.nodeKey == nil || binding.privValidator == nil || binding.privValidator.public == nil || len(binding.snapshots) != 4 {
		return "", fmt.Errorf("%w: bound runtime identity is incomplete", ErrUnsafeNodeConfig)
	}
	observedFingerprint, err := app.ConsensusPublicKeyFingerprint(binding.privValidator.public.Bytes())
	if err != nil {
		return "", fmt.Errorf("%w: bound validator fingerprint is invalid", ErrUnsafeNodeConfig)
	}
	observedRuntimeInstanceID, err := provision.DeriveRuntimeInstanceID(
		binding.snapshots[0].digest,
		observedFingerprint,
		string(binding.nodeKey.ID()),
	)
	if err != nil || observedRuntimeInstanceID != expectedRuntimeInstanceID {
		return "", fmt.Errorf("%w: bound runtime instance identity differs from the activation capsule", ErrUnsafeNodeConfig)
	}
	return observedFingerprint, nil
}

func validateInheritedOperatorFile(file *os.File, requireDuplex bool) error {
	if file == nil {
		return fmt.Errorf("%w: inherited operator descriptor is absent", ErrUnsafeNodeConfig)
	}
	info, err := file.Stat()
	if err != nil {
		return fmt.Errorf("%w: inherited operator descriptor is unreadable", ErrUnsafeNodeConfig)
	}
	if info.Mode()&os.ModeSocket == 0 && info.Mode()&os.ModeNamedPipe == 0 {
		return fmt.Errorf("%w: inherited operator descriptor must be a pipe or local socket", ErrUnsafeNodeConfig)
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		return fmt.Errorf("%w: inherited operator descriptor owner is invalid", ErrUnsafeNodeConfig)
	}
	if requireDuplex && info.Mode()&os.ModeSocket == 0 {
		return fmt.Errorf("%w: inherited operator gate must be a duplex local socket", ErrUnsafeNodeConfig)
	}
	if info.Mode()&os.ModeSocket != 0 {
		if err := validateInheritedUnixStream(file); err != nil {
			return fmt.Errorf("%w: inherited operator socket identity is invalid", ErrUnsafeNodeConfig)
		}
	}
	return nil
}

func validateInheritedUnixStream(file *os.File) error {
	raw, err := file.SyscallConn()
	if err != nil {
		return err
	}
	var validationError error
	if err := raw.Control(func(descriptor uintptr) {
		fd := int(descriptor)
		socketType, err := unix.GetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_TYPE)
		if err != nil || socketType != unix.SOCK_STREAM {
			validationError = errors.New("operator socket is not a stream")
			return
		}
		local, err := unix.Getsockname(fd)
		if err != nil {
			validationError = errors.New("operator socket local identity is unavailable")
			return
		}
		if _, ok := local.(*unix.SockaddrUnix); !ok {
			validationError = errors.New("operator socket is not local")
			return
		}
		peer, err := unix.Getpeername(fd)
		if err != nil {
			validationError = errors.New("operator socket is not connected")
			return
		}
		if _, ok := peer.(*unix.SockaddrUnix); !ok {
			validationError = errors.New("operator socket peer is not local")
			return
		}
		if !operatorPeerEUIDMatches(fd) {
			validationError = errors.New("operator socket peer owner is invalid")
		}
	}); err != nil {
		return err
	}
	return validationError
}

func readOperatorActivationLine(ctx context.Context, gate *os.File, reader *bufio.Reader, lifetimeDone <-chan struct{}) ([]byte, error) {
	readFinished := make(chan struct{})
	interruptFinished := make(chan struct{})
	go func() {
		defer close(interruptFinished)
		select {
		case <-ctx.Done():
		case <-lifetimeDone:
		case <-readFinished:
			return
		}
		if err := interruptOperatorRead(gate); err != nil {
			_ = gate.Close()
		}
	}()

	body, err := readOperatorLine(reader)
	close(readFinished)
	<-interruptFinished
	if ctx.Err() != nil || channelClosed(lifetimeDone) {
		return nil, errors.New("operator activation read was interrupted")
	}
	return body, err
}

func interruptOperatorRead(file *os.File) error {
	raw, err := file.SyscallConn()
	if err != nil {
		return err
	}
	var shutdownError error
	if err := raw.Control(func(descriptor uintptr) {
		shutdownError = unix.Shutdown(int(descriptor), unix.SHUT_RD)
	}); err != nil {
		return err
	}
	return shutdownError
}

func channelClosed(channel <-chan struct{}) bool {
	select {
	case <-channel:
		return true
	default:
		return false
	}
}

func parseOperatorCapsule(body []byte) (operatorActivationCapsule, error) {
	if err := requireExactJSONObjectKeys(body,
		[]string{"activationAuthority", "binarySha256", "candidateIdentitySha256", "chainId", "consensusPublicKeyFingerprintSha256", "genesisAppHashSha256", "genesisSha256", "kind", "leaseId", "nodeKeySha256", "nonce", "processIdentitySha256", "processPid", "registryId", "runtimeInstanceId", "runtimeRoot", "schemaVersion", "signingStateSha256", "sourceCommit", "sourceTree", "validatorKeySha256"},
		[]string{"activationAuthority", "binarySha256", "candidateIdentitySha256", "chainId", "consensusPublicKeyFingerprintSha256", "genesisAppHashSha256", "genesisSha256", "kind", "leaseId", "nodeKeySha256", "nonce", "processIdentitySha256", "processPid", "registryId", "runtimeInstanceId", "runtimeRoot", "schemaVersion", "signingStateSha256", "sourceCommit", "sourceTree", "validatorKeySha256"},
		"operator activation capsule"); err != nil {
		return operatorActivationCapsule{}, err
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	var capsule operatorActivationCapsule
	if err := decoder.Decode(&capsule); err != nil {
		return capsule, fmt.Errorf("%w: activation capsule is invalid", ErrUnsafeNodeConfig)
	}
	if capsule.SchemaVersion != operatorCapsuleSchema || capsule.Kind != operatorCapsuleKind || capsule.ActivationAuthority != operatorCapsuleAuthority || capsule.ChainID != app.CanonicalChainID {
		return capsule, fmt.Errorf("%w: activation capsule identity is invalid", ErrUnsafeNodeConfig)
	}
	if capsule.RuntimeRoot == "" || !filepath.IsAbs(capsule.RuntimeRoot) || filepath.Clean(capsule.RuntimeRoot) != capsule.RuntimeRoot {
		return capsule, fmt.Errorf("%w: activation runtime root is invalid", ErrUnsafeNodeConfig)
	}
	for _, value := range []string{capsule.GenesisSHA256, capsule.GenesisAppHashSHA256, capsule.CandidateIdentitySHA256, capsule.BinarySHA256, capsule.NodeKeySHA256, capsule.ValidatorKeySHA256, capsule.SigningStateSHA256} {
		if err := validateLowerSHA256(value); err != nil {
			return capsule, fmt.Errorf("%w: activation digest is invalid", ErrUnsafeNodeConfig)
		}
	}
	if err := validateLowerSHA256(capsule.ConsensusPublicKeyFingerprintSHA256); err != nil {
		return capsule, fmt.Errorf("%w: activation consensus identity is invalid", ErrUnsafeNodeConfig)
	}
	if capsule.ProcessPID != os.Getpid() || validateLowerSHA256(capsule.ProcessIdentitySHA256) != nil {
		return capsule, fmt.Errorf("%w: activation process identity is invalid", ErrUnsafeNodeConfig)
	}
	if validateLowerGitObject(capsule.SourceCommit) != nil || validateLowerGitObject(capsule.SourceTree) != nil || capsule.SourceCommit == capsule.SourceTree {
		return capsule, fmt.Errorf("%w: activation source identity is invalid", ErrUnsafeNodeConfig)
	}
	if validateLowerSHA256(capsule.RuntimeInstanceID) != nil {
		return capsule, fmt.Errorf("%w: activation runtime instance identity is invalid", ErrUnsafeNodeConfig)
	}
	for _, value := range []string{capsule.RegistryID, capsule.LeaseID} {
		if !validOperatorIdentifier(value) {
			return capsule, fmt.Errorf("%w: activation authority identity is invalid", ErrUnsafeNodeConfig)
		}
	}
	if len(capsule.Nonce) != 64 || validateLowerSHA256(capsule.Nonce) != nil {
		return capsule, fmt.Errorf("%w: activation nonce is invalid", ErrUnsafeNodeConfig)
	}
	return capsule, nil
}

func validateLowerGitObject(value string) error {
	if len(value) != 40 || strings.ToLower(value) != value {
		return errors.New("invalid Git object identity")
	}
	decoded, err := hex.DecodeString(value)
	if err != nil || len(decoded) != 20 {
		return errors.New("invalid Git object identity")
	}
	return nil
}

func validOperatorIdentifier(value string) bool {
	if len(value) < 16 || len(value) > 128 || strings.HasPrefix(value, "-") || strings.HasSuffix(value, "-") {
		return false
	}
	for _, character := range value {
		if (character >= 'a' && character <= 'z') || (character >= '0' && character <= '9') || character == '-' {
			continue
		}
		return false
	}
	return true
}

func readOperatorLine(reader *bufio.Reader) ([]byte, error) {
	if reader == nil {
		return nil, errors.New("invalid operator message frame")
	}
	line := make([]byte, 0, reader.Size())
	for {
		fragment, err := reader.ReadSlice('\n')
		if len(fragment) > operatorMessageMaxBytes-len(line) {
			return nil, errors.New("invalid operator message frame")
		}
		line = append(line, fragment...)
		if err == nil {
			break
		}
		if !errors.Is(err, bufio.ErrBufferFull) {
			return nil, errors.New("invalid operator message frame")
		}
	}
	if len(line) < 2 || line[len(line)-1] != '\n' {
		return nil, errors.New("invalid operator message frame")
	}
	return line[:len(line)-1], nil
}

type inheritedSigningLease struct {
	mu            sync.Mutex
	gate          *os.File
	reader        *bufio.Reader
	lifetime      *os.File
	capsuleSHA256 string
	sequence      uint64
	done          chan struct{}
	closeOnce     sync.Once
	stopOnce      sync.Once
	watchDone     chan struct{}
	watchStopRead *os.File
	watchStop     *os.File
	lifetimeEnded chan struct{}
	operatorStop  bool
}

func newInheritedSigningLease(gate *os.File, reader *bufio.Reader, lifetime *os.File, capsuleSHA256 string) (*inheritedSigningLease, error) {
	lifetimeCopy, err := duplicateOperatorFile(lifetime, "aen-operator-lifetime-watch", false)
	if err != nil {
		return nil, err
	}
	watchStopRead, watchStop, err := os.Pipe()
	if err != nil {
		_ = lifetimeCopy.Close()
		return nil, err
	}
	lease := &inheritedSigningLease{
		gate: gate, reader: reader, lifetime: lifetimeCopy, capsuleSHA256: capsuleSHA256,
		done: make(chan struct{}), watchDone: make(chan struct{}),
		watchStopRead: watchStopRead, watchStop: watchStop,
		lifetimeEnded: make(chan struct{}),
	}
	go lease.watchLifetime()
	return lease, nil
}

func duplicateOperatorFile(file *os.File, name string, nonblocking bool) (*os.File, error) {
	if file == nil {
		return nil, errors.New("operator descriptor is absent")
	}
	raw, err := file.SyscallConn()
	if err != nil {
		return nil, err
	}
	duplicate := -1
	var duplicateError error
	if err := raw.Control(func(descriptor uintptr) {
		duplicate, duplicateError = unix.Dup(int(descriptor))
		if duplicateError == nil {
			unix.CloseOnExec(duplicate)
			if nonblocking {
				duplicateError = unix.SetNonblock(duplicate, true)
			}
			if duplicateError != nil {
				_ = unix.Close(duplicate)
				duplicate = -1
			}
		}
	}); err != nil {
		return nil, err
	}
	if duplicateError != nil {
		return nil, duplicateError
	}
	copy := os.NewFile(uintptr(duplicate), name)
	if copy == nil {
		_ = unix.Close(duplicate)
		return nil, errors.New("operator descriptor duplication failed")
	}
	return copy, nil
}

func (lease *inheritedSigningLease) Done() <-chan struct{} {
	return lease.done
}

func (lease *inheritedSigningLease) WithSigningAuthority(operation func() error) error {
	if operation == nil {
		return ErrSigningLeaseEnded
	}
	lease.mu.Lock()
	defer lease.mu.Unlock()
	select {
	case <-lease.lifetimeEnded:
		lease.markOperatorStopLocked()
		return ErrOperatorRequestedStop
	default:
	}
	select {
	case <-lease.done:
		return ErrSigningLeaseEnded
	default:
	}
	lease.sequence++
	status, err := lease.roundTrip("BEGIN", "PENDING", operatorGateStatusGranted, operatorGateStatusStopping)
	if err != nil {
		lease.revokeLocked()
		return err
	}
	if status == operatorGateStatusStopping {
		select {
		case <-lease.lifetimeEnded:
			lease.markOperatorStopLocked()
			return ErrOperatorRequestedStop
		case <-time.After(operatorRoundTripTimeout):
			lease.revokeLocked()
			return fmt.Errorf("%w: STOPPING response preceded authenticated FD4 EOF", ErrSigningLeaseEnded)
		}
	}
	operationError := operation()
	state := "SUCCEEDED"
	if operationError != nil {
		state = "FAILED"
	}
	if _, err := lease.roundTrip("END", state, operatorGateStatusComplete); err != nil {
		lease.revokeLocked()
		return err
	}
	return operationError
}

func (lease *inheritedSigningLease) roundTrip(phase string, state string, expectedStatuses ...string) (string, error) {
	request := operatorGateRequest{
		SchemaVersion:  2,
		Kind:           operatorGateRequestKind,
		Phase:          phase,
		Sequence:       lease.sequence,
		CapsuleSHA256:  lease.capsuleSHA256,
		OperationState: state,
	}
	body, err := json.Marshal(request)
	if err != nil {
		return "", ErrSigningLeaseEnded
	}
	body = append(body, '\n')
	deadline := time.Now().Add(operatorRoundTripTimeout)
	if err := lease.gate.SetDeadline(deadline); err != nil {
		return "", fmt.Errorf("%w: operator gate deadline failed", ErrSigningLeaseEnded)
	}
	defer lease.gate.SetDeadline(time.Time{})
	if err := writeOperatorFrame(lease.gate, body); err != nil {
		return "", fmt.Errorf("%w: operator gate write failed", ErrSigningLeaseEnded)
	}
	responseBytes, err := readOperatorLine(lease.reader)
	if err != nil {
		return "", fmt.Errorf("%w: operator gate response failed", ErrSigningLeaseEnded)
	}
	if err := requireExactJSONObjectKeys(responseBytes,
		[]string{"capsuleSha256", "kind", "schemaVersion", "sequence", "status"},
		[]string{"capsuleSha256", "kind", "schemaVersion", "sequence", "status"},
		"operator signing response"); err != nil {
		return "", fmt.Errorf("%w: operator gate response is invalid", ErrSigningLeaseEnded)
	}
	var response operatorGateResponse
	decoder := json.NewDecoder(bytes.NewReader(responseBytes))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&response); err != nil || response.SchemaVersion != 2 || response.Kind != operatorGateResponseKind || response.Sequence != lease.sequence || response.CapsuleSHA256 != lease.capsuleSHA256 {
		return "", fmt.Errorf("%w: operator gate response identity mismatch", ErrSigningLeaseEnded)
	}
	for _, expected := range expectedStatuses {
		if response.Status == expected {
			return response.Status, nil
		}
	}
	return "", fmt.Errorf("%w: operator gate response status mismatch", ErrSigningLeaseEnded)
}

func (lease *inheritedSigningLease) markOperatorStopLocked() {
	lease.closeOnce.Do(func() {
		lease.operatorStop = true
		close(lease.done)
	})
}

func (lease *inheritedSigningLease) watchLifetime() {
	defer close(lease.watchDone)
	pollDescriptors := []unix.PollFd{
		{Fd: int32(lease.lifetime.Fd()), Events: unix.POLLIN},
		{Fd: int32(lease.watchStopRead.Fd()), Events: unix.POLLIN},
	}
	for {
		_, err := unix.Poll(pollDescriptors, -1)
		if errors.Is(err, syscall.EINTR) {
			continue
		}
		if err != nil {
			lease.revoke()
			return
		}
		if pollDescriptors[1].Revents != 0 {
			return
		}
		if pollDescriptors[0].Revents != 0 {
			if inheritedOperatorLifetimeAtEOF(int(lease.lifetime.Fd())) {
				close(lease.lifetimeEnded)
				lease.revokeFromOperatorLifetime()
			} else {
				lease.revoke()
			}
			return
		}
	}
}

func inheritedOperatorLifetimeAtEOF(descriptor int) bool {
	var probe [1]byte
	for {
		count, err := unix.Read(descriptor, probe[:])
		if errors.Is(err, syscall.EINTR) {
			continue
		}
		return err == nil && count == 0
	}
}

func (lease *inheritedSigningLease) close() {
	lease.revoke()
	lease.stopOnce.Do(func() {
		_ = lease.watchStop.Close()
		<-lease.watchDone
		_ = lease.watchStopRead.Close()
		_ = lease.lifetime.Close()
	})
}

func (lease *inheritedSigningLease) revoke() {
	lease.mu.Lock()
	defer lease.mu.Unlock()
	lease.revokeLocked()
}

func (lease *inheritedSigningLease) revokeFromOperatorLifetime() {
	lease.mu.Lock()
	defer lease.mu.Unlock()
	lease.markOperatorStopLocked()
}

func (lease *inheritedSigningLease) revokeLocked() {
	lease.closeOnce.Do(func() {
		lease.operatorStop = false
		close(lease.done)
	})
}

func (lease *inheritedSigningLease) operatorRequestedStopObserved() bool {
	lease.mu.Lock()
	defer lease.mu.Unlock()
	return lease.operatorStop
}

var _ signingLease = (*inheritedSigningLease)(nil)

func writeOperatorFrame(file *os.File, body []byte) error {
	for len(body) > 0 {
		written, err := file.Write(body)
		if err != nil {
			return err
		}
		if written <= 0 {
			return errors.New("zero-byte operator write")
		}
		body = body[written:]
	}
	return nil
}
