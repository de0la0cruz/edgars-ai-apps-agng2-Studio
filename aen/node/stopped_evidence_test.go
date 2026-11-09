package aennode

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

func TestStoppedEvidenceAckIsExactHashBoundAndSole(t *testing.T) {
	t.Parallel()
	for _, test := range []struct {
		name    string
		mode    string
		wantErr bool
	}{
		{name: "exact", mode: "exact"},
		{name: "missing", mode: "missing", wantErr: true},
		{name: "wrong", mode: "wrong", wantErr: true},
		{name: "replayed", mode: "replayed", wantErr: true},
		{name: "trailing byte", mode: "trailing-byte", wantErr: true},
		{name: "second frame", mode: "second-frame", wantErr: true},
		{name: "no EOF", mode: "no-eof", wantErr: true},
		{name: "wrong schema", mode: "wrong-schema", wantErr: true},
		{name: "wrong kind", mode: "wrong-kind", wantErr: true},
		{name: "wrong status", mode: "wrong-status", wantErr: true},
		{name: "wrong authority", mode: "wrong-authority", wantErr: true},
		{name: "duplicate key", mode: "duplicate-key", wantErr: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			descriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, descriptor := range descriptors {
				if err := syscall.SetNonblock(descriptor, true); err != nil {
					t.Fatal(err)
				}
			}
			node := os.NewFile(uintptr(descriptors[0]), "stopped-ack-node")
			supervisor := os.NewFile(uintptr(descriptors[1]), "stopped-ack-supervisor")
			defer node.Close()
			defer supervisor.Close()
			body := []byte(`{"kind":"stopped-fixture"}`)
			served := make(chan error, 1)
			go func() {
				observed, readErr := readOperatorLine(bufio.NewReaderSize(supervisor, operatorMessageMaxBytes))
				if readErr != nil {
					served <- readErr
					return
				}
				if string(observed) != string(body) {
					served <- errors.New("supervisor observed substituted stopped evidence")
					return
				}
				if test.mode == "missing" {
					served <- syscall.Shutdown(int(supervisor.Fd()), syscall.SHUT_WR)
					return
				}
				digest := sha256.Sum256(body)
				digestHex := hex.EncodeToString(digest[:])
				if test.mode == "wrong" {
					digestHex = strings.Repeat("0", 64)
				} else if test.mode == "replayed" {
					replayed := sha256.Sum256([]byte("another stopped message"))
					digestHex = hex.EncodeToString(replayed[:])
				}
				ackValue := operatorStoppedEvidenceAck{
					SchemaVersion:          operatorStoppedAckSchema,
					Kind:                   operatorStoppedAckKind,
					Status:                 operatorStoppedAckStatus,
					CanonicalMessageSHA256: digestHex,
					ActivationAuthority:    "NONE",
				}
				switch test.mode {
				case "wrong-schema":
					ackValue.SchemaVersion = "agng-aen-d1a-stopped-checkpoint-ack-v0"
				case "wrong-kind":
					ackValue.Kind = "agng.aen.d1a.stopped-checkpoint-ack.wrong"
				case "wrong-status":
					ackValue.Status = "STOPPED_EVIDENCE_REJECTED"
				case "wrong-authority":
					ackValue.ActivationAuthority = "START"
				}
				ack, marshalErr := json.Marshal(ackValue)
				if test.mode == "duplicate-key" {
					ack = []byte(`{"schemaVersion":"agng-aen-d1a-stopped-checkpoint-ack-v1","schemaVersion":"agng-aen-d1a-stopped-checkpoint-ack-v1","kind":"agng.aen.d1a.stopped-checkpoint-ack.v1","status":"STOPPED_EVIDENCE_ACCEPTED_NONAUTHORIZING","canonicalMessageSha256":"` + digestHex + `","activationAuthority":"NONE"}`)
				}
				if marshalErr == nil {
					marshalErr = writeOperatorFrame(supervisor, append(ack, '\n'))
				}
				if marshalErr == nil && test.mode == "trailing-byte" {
					marshalErr = writeOperatorFrame(supervisor, []byte("x"))
				}
				if marshalErr == nil && test.mode == "second-frame" {
					marshalErr = writeOperatorFrame(supervisor, append(ack, '\n'))
				}
				if marshalErr == nil && test.mode != "no-eof" {
					marshalErr = syscall.Shutdown(int(supervisor.Fd()), syscall.SHUT_WR)
				}
				served <- marshalErr
			}()
			timeout := operatorRoundTripTimeout
			if test.mode == "no-eof" {
				timeout = 50 * time.Millisecond
			}
			err = exchangeStoppedEvidenceAckWithin(node, body, timeout)
			if servedErr := <-served; servedErr != nil {
				t.Fatal(servedErr)
			}
			if test.wantErr && !errors.Is(err, ErrUnsafeNodeConfig) {
				t.Fatalf("ACK exchange error = %v, want ErrUnsafeNodeConfig", err)
			}
			if !test.wantErr && err != nil {
				t.Fatalf("exact ACK rejected: %v", err)
			}
		})
	}
}

func TestReadOperatorLineRejectsOverBoundFrameWithoutNewline(t *testing.T) {
	t.Parallel()
	descriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, descriptor := range descriptors {
		if err := syscall.SetNonblock(descriptor, true); err != nil {
			t.Fatal(err)
		}
	}
	node := os.NewFile(uintptr(descriptors[0]), "bounded-frame-node")
	peer := os.NewFile(uintptr(descriptors[1]), "bounded-frame-peer")
	defer node.Close()
	defer peer.Close()
	if err := node.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() {
		writeErr := writeOperatorFrame(peer, bytes.Repeat([]byte{'x'}, operatorMessageMaxBytes+1))
		if writeErr == nil {
			writeErr = syscall.Shutdown(int(peer.Fd()), syscall.SHUT_WR)
		}
		served <- writeErr
	}()
	if _, err := readOperatorLine(bufio.NewReaderSize(node, 1_024)); err == nil {
		t.Fatal("over-bound no-newline operator frame was accepted")
	}
	if err := <-served; err != nil {
		t.Fatal(err)
	}
}

func validStoppedEvidenceFixture() (stoppedEvidenceIdentity, stoppedNodeState) {
	return stoppedEvidenceIdentity{
			ProcessPID:                          os.Getpid(),
			ProcessIdentitySHA256:               strings.Repeat("1", 64),
			ActivationNonceSHA256:               strings.Repeat("2", 64),
			CapsuleSHA256:                       strings.Repeat("3", 64),
			RuntimeInstanceID:                   strings.Repeat("4", 64),
			ChainID:                             app.CanonicalChainID,
			GenesisSHA256:                       strings.Repeat("5", 64),
			GenesisAppHashSHA256:                strings.Repeat("9", 64),
			ConsensusPublicKeyFingerprintSHA256: strings.Repeat("6", 64),
		}, stoppedNodeState{
			Checkpoint: stoppedCheckpoint{
				Height:          8,
				BlockHashSHA256: strings.Repeat("7", 64),
				AppHashSHA256:   strings.Repeat("8", 64),
			},
			SigningHRS: stoppedSigningHRS{Height: 9, Round: 0, Step: 1},
		}
}

func TestStoppedEvidenceCanonicalClosedMessage(t *testing.T) {
	t.Parallel()
	identity, state := validStoppedEvidenceFixture()
	body, err := marshalStoppedEvidence(identity, state)
	if err != nil {
		t.Fatal(err)
	}
	if len(body) == 0 || len(body)+1 > maxStoppedEvidenceBytes || body[len(body)-1] == '\n' {
		t.Fatalf("canonical stopped evidence length/framing = %d", len(body))
	}
	var decoded stoppedEvidenceMessage
	if err := json.Unmarshal(body, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.ProcessPID != os.Getpid() || decoded.Checkpoint != state.Checkpoint || decoded.SigningHRS != state.SigningHRS {
		t.Fatalf("decoded stopped evidence = %#v", decoded)
	}
	second, err := json.Marshal(decoded)
	if err != nil {
		t.Fatal(err)
	}
	if string(second) != string(body) {
		t.Fatal("stopped evidence is not byte-stable canonical JSON")
	}
}

func TestStoppedEvidenceAcceptsExactUncommittedGenesisState(t *testing.T) {
	t.Parallel()
	identity, state := validStoppedEvidenceFixture()
	state.Checkpoint.Height = 0
	state.Checkpoint.BlockHashSHA256 = strings.Repeat("0", 64)
	state.Checkpoint.AppHashSHA256 = identity.GenesisAppHashSHA256
	state.SigningHRS = stoppedSigningHRS{Height: 0, Round: 0, Step: 0}
	if _, err := marshalStoppedEvidence(identity, state); err != nil {
		t.Fatalf("exact uncommitted genesis checkpoint rejected: %v", err)
	}
}

func TestStoppedEvidenceAcceptsFirstHeightSigningAheadOfGenesisCheckpoint(t *testing.T) {
	t.Parallel()
	identity, state := validStoppedEvidenceFixture()
	state.Checkpoint.Height = 0
	state.Checkpoint.BlockHashSHA256 = strings.Repeat("0", 64)
	state.Checkpoint.AppHashSHA256 = identity.GenesisAppHashSHA256
	state.SigningHRS = stoppedSigningHRS{Height: 1, Round: 0, Step: 2}
	if _, err := marshalStoppedEvidence(identity, state); err != nil {
		t.Fatalf("first-height durable signing position rejected: %v", err)
	}
}

func TestStoppedEvidenceRejectsMismatchedIdentityCheckpointAndHRS(t *testing.T) {
	t.Parallel()
	for name, mutate := range map[string]func(*stoppedEvidenceIdentity, *stoppedNodeState){
		"wrong process": func(identity *stoppedEvidenceIdentity, _ *stoppedNodeState) {
			identity.ProcessPID++
		},
		"wrong chain": func(identity *stoppedEvidenceIdentity, _ *stoppedNodeState) {
			identity.ChainID = "agng-aen-devnet-other"
		},
		"invalid process digest": func(identity *stoppedEvidenceIdentity, _ *stoppedNodeState) {
			identity.ProcessIdentitySHA256 = strings.Repeat("g", 64)
		},
		"zero checkpoint": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.Checkpoint.Height = 0
		},
		"invalid block hash": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.Checkpoint.BlockHashSHA256 = strings.Repeat("g", 64)
		},
		"committed height before precommit": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.SigningHRS = stoppedSigningHRS{Height: state.Checkpoint.Height, Round: 0, Step: 2}
		},
		"stale HRS": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.SigningHRS.Height = state.Checkpoint.Height - 1
		},
		"advanced HRS": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.SigningHRS.Height = state.Checkpoint.Height + 2
		},
		"negative round": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.SigningHRS.Round = -1
		},
		"invalid step": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.SigningHRS.Step = 4
		},
		"zero step after commit": func(_ *stoppedEvidenceIdentity, state *stoppedNodeState) {
			state.SigningHRS.Step = 0
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			identity, state := validStoppedEvidenceFixture()
			mutate(&identity, &state)
			if _, err := marshalStoppedEvidence(identity, state); !errors.Is(err, ErrUnsafeNodeConfig) {
				t.Fatalf("marshal error = %v, want ErrUnsafeNodeConfig", err)
			}
		})
	}
}

func TestStoppedNodeStateRequiresExactSHA256HashBytes(t *testing.T) {
	t.Parallel()
	if _, err := stoppedNodeStateFromDurableValues(8, make([]byte, 31), make([]byte, 32), 8, 0, 1); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("short block hash error = %v, want ErrUnsafeNodeConfig", err)
	}
	if _, err := stoppedNodeStateFromDurableValues(8, make([]byte, 32), make([]byte, 33), 8, 0, 1); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("long app hash error = %v, want ErrUnsafeNodeConfig", err)
	}
}
