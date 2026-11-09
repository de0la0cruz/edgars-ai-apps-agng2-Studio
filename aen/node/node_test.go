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
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	cmtproto "github.com/cometbft/cometbft/api/cometbft/types/v1"
	cmtconfig "github.com/cometbft/cometbft/config"
	"github.com/cometbft/cometbft/crypto"
	cmtjson "github.com/cometbft/cometbft/libs/json"
	"github.com/cometbft/cometbft/p2p"
	"github.com/cometbft/cometbft/privval"
	cmtTypes "github.com/cometbft/cometbft/types"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/provision"
)

const nodeTestChainID = "agng-aen-d1a-devnet-1"

func TestNewLoopbackConfigIsNarrowAndValid(t *testing.T) {
	t.Parallel()
	config, err := newLoopbackConfig(filepath.Join(t.TempDir(), "runtime"))
	if err != nil {
		t.Fatal(err)
	}
	if config.RPC.ListenAddress != DefaultRPCListenAddress || config.P2P.ListenAddress != DefaultP2PListenAddress {
		t.Fatalf("unexpected listener defaults: RPC=%q P2P=%q", config.RPC.ListenAddress, config.P2P.ListenAddress)
	}
	if config.Mempool.Type != cmtconfig.MempoolTypeFlood || config.Mempool.Size != 1 || config.Mempool.Broadcast || !config.Consensus.CreateEmptyBlocks {
		t.Fatalf("unexpected block policy: mempool=%q size=%d broadcast=%t empty=%t", config.Mempool.Type, config.Mempool.Size, config.Mempool.Broadcast, config.Consensus.CreateEmptyBlocks)
	}
	if err := validateLoopbackConfig(config); err != nil {
		t.Fatal(err)
	}
}

func TestValidateLoopbackConfigRejectsBoundaryExpansion(t *testing.T) {
	t.Parallel()
	tests := map[string]func(*cmtconfig.Config){
		"wildcard RPC":     func(config *cmtconfig.Config) { config.RPC.ListenAddress = "tcp://0.0.0.0:27657" },
		"hostname RPC":     func(config *cmtconfig.Config) { config.RPC.ListenAddress = "tcp://localhost:27657" },
		"alternate RPC":    func(config *cmtconfig.Config) { config.RPC.ListenAddress = "tcp://127.0.0.1:26657" },
		"wildcard P2P":     func(config *cmtconfig.Config) { config.P2P.ListenAddress = "tcp://0.0.0.0:26656" },
		"unsafe RPC":       func(config *cmtconfig.Config) { config.RPC.Unsafe = true },
		"public gRPC":      func(config *cmtconfig.Config) { config.GRPC.ListenAddress = "tcp://127.0.0.1:27658" },
		"gRPC version":     func(config *cmtconfig.Config) { config.GRPC.VersionService.Enabled = true },
		"gRPC block":       func(config *cmtconfig.Config) { config.GRPC.BlockService.Enabled = true },
		"gRPC results":     func(config *cmtconfig.Config) { config.GRPC.BlockResultsService.Enabled = true },
		"privileged gRPC":  func(config *cmtconfig.Config) { config.GRPC.Privileged.ListenAddress = "tcp://127.0.0.1:27659" },
		"gRPC pruning":     func(config *cmtconfig.Config) { config.GRPC.Privileged.PruningService.Enabled = true },
		"nil gRPC":         func(config *cmtconfig.Config) { config.GRPC = nil },
		"nil gRPC service": func(config *cmtconfig.Config) { config.GRPC.BlockService = nil },
		"CORS":             func(config *cmtconfig.Config) { config.RPC.CORSAllowedOrigins = []string{"*"} },
		"pprof":            func(config *cmtconfig.Config) { config.RPC.PprofListenAddress = "127.0.0.1:6060" },
		"signer socket":    func(config *cmtconfig.Config) { config.PrivValidatorListenAddr = "tcp://127.0.0.1:26659" },
		"database path":    func(config *cmtconfig.Config) { config.DBPath = filepath.Join(config.RootDir, "other-data") },
		"address book path": func(config *cmtconfig.Config) {
			config.P2P.AddrBook = filepath.Join(config.RootDir, "other-address-book.json")
		},
		"consensus WAL path": func(config *cmtconfig.Config) {
			config.Consensus.WalPath = filepath.Join(config.RootDir, "other.wal")
		},
		"seed":              func(config *cmtconfig.Config) { config.P2P.Seeds = "peer@127.0.0.1:26656" },
		"peer exchange":     func(config *cmtconfig.Config) { config.P2P.PexReactor = true },
		"inbound peer":      func(config *cmtconfig.Config) { config.P2P.MaxNumInboundPeers = 1 },
		"nop mempool":       func(config *cmtconfig.Config) { config.Mempool.Type = cmtconfig.MempoolTypeNop },
		"oversized mempool": func(config *cmtconfig.Config) { config.Mempool.Size = 64 },
		"broadcast":         func(config *cmtconfig.Config) { config.Mempool.Broadcast = true },
		"recheck timeout":   func(config *cmtconfig.Config) { config.Mempool.RecheckTimeout++ },
		"invalid tx cache":  func(config *cmtconfig.Config) { config.Mempool.KeepInvalidTxsInCache = true },
		"persistent gossip": func(config *cmtconfig.Config) { config.Mempool.ExperimentalMaxGossipConnectionsToPersistentPeers = 1 },
		"other gossip": func(config *cmtconfig.Config) {
			config.Mempool.ExperimentalMaxGossipConnectionsToNonPersistentPeers = 1
		},
		"state sync":        func(config *cmtconfig.Config) { config.StateSync.Enable = true },
		"block sync":        func(config *cmtconfig.Config) { config.BlockSync.Version = "v1" },
		"nil block sync":    func(config *cmtconfig.Config) { config.BlockSync = nil },
		"no empty blocks":   func(config *cmtconfig.Config) { config.Consensus.CreateEmptyBlocks = false },
		"discard responses": func(config *cmtconfig.Config) { config.Storage.DiscardABCIResponses = true },
		"compaction":        func(config *cmtconfig.Config) { config.Storage.Compact = true },
		"compaction drift":  func(config *cmtconfig.Config) { config.Storage.CompactionInterval = 999 },
		"key layout":        func(config *cmtconfig.Config) { config.Storage.ExperimentalKeyLayout = "v2" },
		"pruning interval":  func(config *cmtconfig.Config) { config.Storage.Pruning.Interval++ },
		"data companion":    func(config *cmtconfig.Config) { config.Storage.Pruning.DataCompanion.Enabled = true },
		"nil storage":       func(config *cmtconfig.Config) { config.Storage = nil },
		"nil pruning":       func(config *cmtconfig.Config) { config.Storage.Pruning = nil },
		"nil data companion": func(config *cmtconfig.Config) {
			config.Storage.Pruning.DataCompanion = nil
		},
		"transaction index": func(config *cmtconfig.Config) { config.TxIndex.Indexer = "kv" },
		"metrics":           func(config *cmtconfig.Config) { config.Instrumentation.Prometheus = true },
	}
	for name, mutate := range tests {
		mutate := mutate
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			config, err := newLoopbackConfig(filepath.Join(t.TempDir(), "runtime"))
			if err != nil {
				t.Fatal(err)
			}
			mutate(config)
			if err := validateLoopbackConfig(config); !errors.Is(err, ErrUnsafeNodeConfig) {
				t.Fatalf("ValidateLoopbackConfig error = %v, want ErrUnsafeNodeConfig", err)
			}
		})
	}
}

func TestRunInProcessNodeRequiresOperatorSigningLease(t *testing.T) {
	t.Parallel()
	if err := runInProcessNode(context.Background(), nil, nil); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("RunInProcessNode error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestNewInProcessNodeRequiresLiveContext(t *testing.T) {
	t.Parallel()
	if _, err := newInProcessNode(nil, nil, nil, nil, nil); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("nil context error = %v, want ErrUnsafeNodeConfig", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := newInProcessNode(ctx, nil, nil, nil, nil); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("canceled context error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestInheritedOperatorRejectsTCPSockets(t *testing.T) {
	t.Parallel()
	descriptor, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_STREAM, 0)
	if err != nil {
		t.Fatal(err)
	}
	tcpSocket := os.NewFile(uintptr(descriptor), "hostile-inherited-tcp-socket")
	if tcpSocket == nil {
		_ = syscall.Close(descriptor)
		t.Fatal("TCP socket descriptor could not be wrapped")
	}
	defer tcpSocket.Close()

	for _, requireDuplex := range []bool{true, false} {
		if err := validateInheritedOperatorFile(tcpSocket, requireDuplex); !errors.Is(err, ErrUnsafeNodeConfig) {
			t.Fatalf("TCP descriptor error = %v, want ErrUnsafeNodeConfig", err)
		}
	}
}

func TestOperatorCapsuleRequiresExactReleaseBinding(t *testing.T) {
	valid := operatorActivationCapsule{
		SchemaVersion:                       operatorCapsuleSchema,
		Kind:                                operatorCapsuleKind,
		RuntimeRoot:                         "/private/tmp/agng-aen-capsule-test",
		RuntimeInstanceID:                   strings.Repeat("0", sha256.Size*2),
		RegistryID:                          "runtime-registry-0001",
		LeaseID:                             "signing-lease-0001",
		ChainID:                             app.CanonicalChainID,
		GenesisSHA256:                       strings.Repeat("a", sha256.Size*2),
		GenesisAppHashSHA256:                strings.Repeat("f", sha256.Size*2),
		CandidateIdentitySHA256:             strings.Repeat("b", sha256.Size*2),
		SourceCommit:                        strings.Repeat("c", 40),
		SourceTree:                          strings.Repeat("d", 40),
		BinarySHA256:                        strings.Repeat("e", sha256.Size*2),
		NodeKeySHA256:                       strings.Repeat("1", sha256.Size*2),
		ValidatorKeySHA256:                  strings.Repeat("2", sha256.Size*2),
		SigningStateSHA256:                  strings.Repeat("3", sha256.Size*2),
		ConsensusPublicKeyFingerprintSHA256: strings.Repeat("4", sha256.Size*2),
		ProcessPID:                          os.Getpid(),
		ProcessIdentitySHA256:               strings.Repeat("6", sha256.Size*2),
		Nonce:                               strings.Repeat("5", sha256.Size*2),
		ActivationAuthority:                 operatorCapsuleAuthority,
	}
	body, err := json.Marshal(valid)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := parseOperatorCapsule(body); err != nil {
		t.Fatalf("valid exact release binding rejected: %v", err)
	}

	for name, mutate := range map[string]func(*operatorActivationCapsule){
		"missing candidate": func(capsule *operatorActivationCapsule) { capsule.CandidateIdentitySHA256 = "" },
		"invalid binary":    func(capsule *operatorActivationCapsule) { capsule.BinarySHA256 = strings.Repeat("g", 64) },
		"invalid runtime":   func(capsule *operatorActivationCapsule) { capsule.RuntimeInstanceID = "runtime-instance-0001" },
		"uppercase commit":  func(capsule *operatorActivationCapsule) { capsule.SourceCommit = strings.Repeat("C", 40) },
		"same Git objects":  func(capsule *operatorActivationCapsule) { capsule.SourceTree = capsule.SourceCommit },
		"legacy v1 capsule": func(capsule *operatorActivationCapsule) {
			capsule.SchemaVersion = "agng-aen-d1a-activation-capsule-v1"
			capsule.Kind = "agng.aen.d1a.activation-capsule.v1"
		},
		"wrong process PID": func(capsule *operatorActivationCapsule) { capsule.ProcessPID++ },
		"invalid process identity": func(capsule *operatorActivationCapsule) {
			capsule.ProcessIdentitySHA256 = strings.Repeat("g", 64)
		},
	} {
		t.Run(name, func(t *testing.T) {
			candidate := valid
			mutate(&candidate)
			body, err := json.Marshal(candidate)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := parseOperatorCapsule(body); !errors.Is(err, ErrUnsafeNodeConfig) {
				t.Fatalf("parse error = %v, want ErrUnsafeNodeConfig", err)
			}
		})
	}
}

func TestSilentOperatorGateStopsOnCancellationAndLifetimeEOF(t *testing.T) {
	for _, test := range []struct {
		name    string
		trigger func(context.CancelFunc, *os.File)
	}{
		{name: "context cancellation", trigger: func(cancel context.CancelFunc, _ *os.File) { cancel() }},
		{name: "lifetime EOF", trigger: func(_ context.CancelFunc, authority *os.File) { _ = authority.Close() }},
	} {
		t.Run(test.name, func(t *testing.T) {
			descriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, descriptor := range descriptors {
				if err := syscall.SetNonblock(descriptor, true); err != nil {
					t.Fatal(err)
				}
			}
			nodeGate := os.NewFile(uintptr(descriptors[0]), "silent-node-operator-gate")
			operatorGate := os.NewFile(uintptr(descriptors[1]), "silent-operator-node-gate")
			lifetime, lifetimeAuthority, err := os.Pipe()
			if err != nil {
				_ = nodeGate.Close()
				_ = operatorGate.Close()
				t.Fatal(err)
			}
			evidenceDescriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
			if err != nil {
				_ = nodeGate.Close()
				_ = operatorGate.Close()
				_ = lifetime.Close()
				_ = lifetimeAuthority.Close()
				t.Fatal(err)
			}
			nodeEvidence := os.NewFile(uintptr(evidenceDescriptors[0]), "silent-node-stopped-evidence")
			operatorEvidence := os.NewFile(uintptr(evidenceDescriptors[1]), "silent-operator-stopped-evidence")
			defer nodeGate.Close()
			defer operatorGate.Close()
			defer lifetime.Close()
			defer lifetimeAuthority.Close()
			defer nodeEvidence.Close()
			defer operatorEvidence.Close()

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			result := make(chan error, 1)
			go func() { result <- runFromOperatorChannels(ctx, nodeGate, lifetime, nodeEvidence) }()
			test.trigger(cancel, lifetimeAuthority)

			select {
			case err := <-result:
				if !errors.Is(err, ErrUnsafeNodeConfig) {
					t.Fatalf("silent activation error = %v, want ErrUnsafeNodeConfig", err)
				}
			case <-time.After(2 * time.Second):
				t.Fatal("silent activation did not stop after authority ended")
			}
		})
	}
}

func TestOpenSilentLifetimeDoesNotRevokeSigningLease(t *testing.T) {
	t.Parallel()
	descriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if err != nil {
		t.Fatal(err)
	}
	nodeGate := os.NewFile(uintptr(descriptors[0]), "silent-lifetime-node-gate")
	operatorGate := os.NewFile(uintptr(descriptors[1]), "silent-lifetime-operator-gate")
	lifetime, lifetimeAuthority, err := os.Pipe()
	if err != nil {
		_ = nodeGate.Close()
		_ = operatorGate.Close()
		t.Fatal(err)
	}
	defer nodeGate.Close()
	defer operatorGate.Close()
	defer lifetime.Close()
	defer lifetimeAuthority.Close()

	lease, err := newInheritedSigningLease(nodeGate, bufio.NewReader(nodeGate), lifetime, strings.Repeat("a", sha256.Size*2))
	if err != nil {
		t.Fatal(err)
	}
	defer lease.close()
	select {
	case <-lease.Done():
		t.Fatal("an open silent lifetime channel revoked signing authority")
	case <-time.After(100 * time.Millisecond):
	}
}

func TestInheritedSigningLeasePreservesFirstRevocationCause(t *testing.T) {
	t.Parallel()

	protocolFirst := &inheritedSigningLease{done: make(chan struct{})}
	protocolFirst.revoke()
	protocolFirst.revokeFromOperatorLifetime()
	if protocolFirst.operatorRequestedStopObserved() {
		t.Fatal("a protocol-first revocation was reclassified as an operator-requested stop")
	}

	operatorFirst := &inheritedSigningLease{done: make(chan struct{})}
	operatorFirst.revokeFromOperatorLifetime()
	operatorFirst.revoke()
	if !operatorFirst.operatorRequestedStopObserved() {
		t.Fatal("the first authenticated lifetime revocation was not preserved")
	}
	if got := signingLeaseTerminationError(operatorFirst); got != ErrOperatorRequestedStop {
		t.Fatalf("termination error = %v, want ErrOperatorRequestedStop", got)
	}
	if got := signingLeaseTerminationError(protocolFirst); got != ErrSigningLeaseEnded {
		t.Fatalf("termination error = %v, want ErrSigningLeaseEnded", got)
	}
}

func TestInheritedLifetimeWatcherClassifiesOnlyPeerEOFAsOperatorStop(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name  string
		write func(*testing.T, *os.File)
		want  bool
	}{
		{
			name: "peer EOF",
			write: func(t *testing.T, authority *os.File) {
				t.Helper()
				if err := authority.Close(); err != nil {
					t.Fatal(err)
				}
			},
			want: true,
		},
		{
			name: "unexpected lifetime data",
			write: func(t *testing.T, authority *os.File) {
				t.Helper()
				if _, err := authority.Write([]byte{0x01}); err != nil {
					t.Fatal(err)
				}
			},
			want: false,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			descriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
			if err != nil {
				t.Fatal(err)
			}
			nodeGate := os.NewFile(uintptr(descriptors[0]), "classification-node-gate")
			operatorGate := os.NewFile(uintptr(descriptors[1]), "classification-operator-gate")
			lifetime, lifetimeAuthority, err := os.Pipe()
			if err != nil {
				_ = nodeGate.Close()
				_ = operatorGate.Close()
				t.Fatal(err)
			}
			defer nodeGate.Close()
			defer operatorGate.Close()
			defer lifetime.Close()
			defer lifetimeAuthority.Close()

			lease, err := newInheritedSigningLease(
				nodeGate,
				bufio.NewReader(nodeGate),
				lifetime,
				strings.Repeat("a", sha256.Size*2),
			)
			if err != nil {
				t.Fatal(err)
			}
			defer lease.close()
			test.write(t, lifetimeAuthority)
			select {
			case <-lease.Done():
			case <-time.After(2 * time.Second):
				t.Fatal("lifetime watcher did not classify the observed descriptor event")
			}
			if got := lease.operatorRequestedStopObserved(); got != test.want {
				t.Fatalf("operator stop = %v, want %v", got, test.want)
			}
			if got := channelClosed(lease.lifetimeEnded); got != test.want {
				t.Fatalf("authenticated lifetime EOF = %v, want %v", got, test.want)
			}
		})
	}
}

func TestInheritedLifetimeEOFProbeRejectsInvalidDescriptor(t *testing.T) {
	t.Parallel()
	if inheritedOperatorLifetimeAtEOF(-1) {
		t.Fatal("an invalid watcher descriptor was classified as authenticated peer EOF")
	}
}

func TestInheritedLifetimeRevocationWaitsForGrantedOperation(t *testing.T) {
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
	nodeGate := os.NewFile(uintptr(descriptors[0]), "linearized-lifetime-node-gate")
	operatorGate := os.NewFile(uintptr(descriptors[1]), "linearized-lifetime-operator-gate")
	lifetime, lifetimeAuthority, err := os.Pipe()
	if err != nil {
		_ = nodeGate.Close()
		_ = operatorGate.Close()
		t.Fatal(err)
	}
	defer nodeGate.Close()
	defer operatorGate.Close()
	defer lifetime.Close()
	defer lifetimeAuthority.Close()

	digest := strings.Repeat("a", sha256.Size*2)
	lease, err := newInheritedSigningLease(nodeGate, bufio.NewReader(nodeGate), lifetime, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.close()

	endCompleted := make(chan struct{})
	operatorResult := make(chan error, 1)
	go func() {
		reader := bufio.NewReader(operatorGate)
		for _, expected := range []struct {
			phase  string
			state  string
			status string
		}{
			{phase: "BEGIN", state: "PENDING", status: operatorGateStatusGranted},
			{phase: "END", state: "SUCCEEDED", status: operatorGateStatusComplete},
		} {
			body, err := readOperatorLine(reader)
			if err != nil {
				operatorResult <- err
				return
			}
			var request operatorGateRequest
			if err := json.Unmarshal(body, &request); err != nil {
				operatorResult <- err
				return
			}
			if request.SchemaVersion != 2 || request.Kind != operatorGateRequestKind || request.Phase != expected.phase || request.OperationState != expected.state || request.Sequence != 1 || request.CapsuleSHA256 != digest {
				operatorResult <- fmt.Errorf("unexpected operator request: %#v", request)
				return
			}
			response, err := json.Marshal(operatorGateResponse{
				SchemaVersion: 2,
				Kind:          operatorGateResponseKind,
				Status:        expected.status,
				Sequence:      request.Sequence,
				CapsuleSHA256: digest,
			})
			if err == nil {
				err = writeOperatorFrame(operatorGate, append(response, '\n'))
			}
			if err != nil {
				operatorResult <- err
				return
			}
			if expected.phase == "END" {
				close(endCompleted)
			}
		}
		operatorResult <- nil
	}()

	operationStarted := make(chan struct{})
	releaseOperation := make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseOperation) }) }
	defer release()
	signResult := make(chan error, 1)
	go func() {
		signResult <- lease.WithSigningAuthority(func() error {
			close(operationStarted)
			<-releaseOperation
			return nil
		})
	}()

	select {
	case <-operationStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("operator did not grant the signing operation")
	}
	if err := lifetimeAuthority.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-lease.lifetimeEnded:
	case <-time.After(2 * time.Second):
		t.Fatal("lifetime watcher did not observe EOF")
	}
	select {
	case <-lease.Done():
		t.Fatal("lifetime revocation linearized during a granted operation")
	default:
	}
	select {
	case <-endCompleted:
		t.Fatal("operator END completed before the operation was released")
	default:
	}

	release()
	select {
	case err := <-signResult:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("granted signing operation did not complete")
	}
	select {
	case <-endCompleted:
	case <-time.After(2 * time.Second):
		t.Fatal("operator END exchange did not complete")
	}
	select {
	case <-lease.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("lifetime revocation did not linearize after operator END")
	}
	secondOperationCalled := false
	if err := lease.WithSigningAuthority(func() error {
		secondOperationCalled = true
		return nil
	}); err != ErrOperatorRequestedStop {
		t.Fatalf("post-FD4 signing error = %v, want exact ErrOperatorRequestedStop", err)
	}
	if secondOperationCalled {
		t.Fatal("a new signing operation began after authenticated FD4 EOF")
	}
	if err := <-operatorResult; err != nil {
		t.Fatal(err)
	}
}

func TestInheritedGateStoppingNeverInvokesUngrantedCallback(t *testing.T) {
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
	nodeGate := os.NewFile(uintptr(descriptors[0]), "stopping-node-gate")
	operatorGate := os.NewFile(uintptr(descriptors[1]), "stopping-operator-gate")
	lifetime, lifetimeAuthority, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer nodeGate.Close()
	defer operatorGate.Close()
	defer lifetime.Close()
	defer lifetimeAuthority.Close()

	digest := strings.Repeat("a", sha256.Size*2)
	lease, err := newInheritedSigningLease(nodeGate, bufio.NewReader(nodeGate), lifetime, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.close()
	served := make(chan error, 1)
	go func() {
		body, readErr := readOperatorLine(bufio.NewReader(operatorGate))
		if readErr != nil {
			served <- readErr
			return
		}
		var request operatorGateRequest
		if readErr = json.Unmarshal(body, &request); readErr != nil {
			served <- readErr
			return
		}
		if request.SchemaVersion != 2 || request.Kind != operatorGateRequestKind || request.Phase != "BEGIN" || request.OperationState != "PENDING" {
			served <- fmt.Errorf("unexpected ungranted request: %#v", request)
			return
		}
		if readErr = lifetimeAuthority.Close(); readErr != nil {
			served <- readErr
			return
		}
		response, marshalErr := json.Marshal(operatorGateResponse{
			SchemaVersion: 2,
			Kind:          operatorGateResponseKind,
			Status:        operatorGateStatusStopping,
			Sequence:      request.Sequence,
			CapsuleSHA256: digest,
		})
		if marshalErr == nil {
			marshalErr = writeOperatorFrame(operatorGate, append(response, '\n'))
		}
		served <- marshalErr
	}()
	callbacks := 0
	if err := lease.WithSigningAuthority(func() error { callbacks++; return nil }); err != ErrOperatorRequestedStop {
		t.Fatalf("STOPPING result = %v, want exact ErrOperatorRequestedStop", err)
	}
	if err := <-served; err != nil {
		t.Fatal(err)
	}
	if callbacks != 0 || !lease.operatorRequestedStopObserved() {
		t.Fatalf("STOPPING callbacks=%d operatorStop=%v", callbacks, lease.operatorRequestedStopObserved())
	}
}

func TestRuntimeBindingRequiresExactPrivateFiles(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	if _, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(fixture.files.NodeKeyPath, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("public runtime file error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestRuntimeBindingRejectsPathAliases(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	aliased := fixture.files
	aliased.GenesisPath = filepath.Dir(fixture.files.GenesisPath) + string(filepath.Separator) + "." + string(filepath.Separator) + filepath.Base(fixture.files.GenesisPath)
	if _, err := bindRuntimeFiles(fixture.root, aliased, fixture.digests); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("aliased path error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestRuntimeBindingRejectsDigestAndIdentityMismatch(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	wrongDigests := fixture.digests
	wrongDigests.GenesisSHA256 = strings.Repeat("0", sha256.Size*2)
	if _, err := bindRuntimeFiles(fixture.root, fixture.files, wrongDigests); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("wrong digest error = %v, want ErrUnsafeNodeConfig", err)
	}

	genesis, err := cmtTypes.GenesisDocFromFile(fixture.files.GenesisPath)
	if err != nil {
		t.Fatal(err)
	}
	otherValidator, err := privval.GenFilePV(filepath.Join(fixture.root, "unused-key"), filepath.Join(fixture.root, "unused-state"), nil)
	if err != nil {
		t.Fatal(err)
	}
	otherPublicKey, err := otherValidator.GetPubKey()
	if err != nil {
		t.Fatal(err)
	}
	otherAppState, err := app.CanonicalGenesisAppState(otherPublicKey.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	genesis.Validators[0].Address = otherPublicKey.Address()
	genesis.Validators[0].PubKey = otherPublicKey
	genesis.AppState = json.RawMessage(otherAppState)
	if err := genesis.SaveAs(fixture.files.GenesisPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(fixture.files.GenesisPath, 0o600); err != nil {
		t.Fatal(err)
	}
	fixture.digests.GenesisSHA256 = fileSHA256(t, fixture.files.GenesisPath)
	if _, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("validator/genesis mismatch error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestRuntimeBindingRejectsUnknownNestedKeyFields(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	body, err := os.ReadFile(fixture.files.NodeKeyPath)
	if err != nil {
		t.Fatal(err)
	}
	var nodeKey map[string]any
	if err := json.Unmarshal(body, &nodeKey); err != nil {
		t.Fatal(err)
	}
	privateKey, ok := nodeKey["priv_key"].(map[string]any)
	if !ok {
		t.Fatal("node key private-key wrapper is not an object")
	}
	privateKey["ignored"] = true
	mutated, err := json.Marshal(nodeKey)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fixture.files.NodeKeyPath, mutated, 0o600); err != nil {
		t.Fatal(err)
	}
	fixture.digests.NodeKeySHA256 = fileSHA256(t, fixture.files.NodeKeyPath)
	if _, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("unknown nested key field error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestRuntimeBindingRejectsGenesisFieldsThatCometWouldDefault(t *testing.T) {
	t.Parallel()
	tests := map[string]func(*cmtTypes.GenesisDoc){
		"zero genesis time":       func(genesis *cmtTypes.GenesisDoc) { genesis.GenesisTime = time.Time{} },
		"zero initial height":     func(genesis *cmtTypes.GenesisDoc) { genesis.InitialHeight = 0 },
		"empty validator address": func(genesis *cmtTypes.GenesisDoc) { genesis.Validators[0].Address = nil },
	}
	for name, mutate := range tests {
		mutate := mutate
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			fixture := newRuntimeFixture(t)
			genesis, err := cmtTypes.GenesisDocFromFile(fixture.files.GenesisPath)
			if err != nil {
				t.Fatal(err)
			}
			mutate(genesis)
			if err := genesis.SaveAs(fixture.files.GenesisPath); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(fixture.files.GenesisPath, 0o600); err != nil {
				t.Fatal(err)
			}
			fixture.digests.GenesisSHA256 = fileSHA256(t, fixture.files.GenesisPath)
			if _, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests); !errors.Is(err, ErrUnsafeNodeConfig) {
				t.Fatalf("default-completed genesis error = %v, want ErrUnsafeNodeConfig", err)
			}
		})
	}
}

func TestRuntimeBindingGenesisProviderReturnsDefensiveCompletedClones(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatal(err)
	}
	provider := binding.genesisProvider()
	first, err := provider()
	if err != nil {
		t.Fatal(err)
	}
	expectedTime := first.GenesisDoc.GenesisTime
	expectedAddress := bytes.Clone(first.GenesisDoc.Validators[0].Address)
	expectedPublicKey := bytes.Clone(first.GenesisDoc.Validators[0].PubKey.Bytes())
	expectedAppState := bytes.Clone(first.GenesisDoc.AppState)
	expectedKeyType := first.GenesisDoc.ConsensusParams.Validator.PubKeyTypes[0]
	exactRawHash := sha256.Sum256(binding.snapshots[0].body)
	expectedChecksum := bytes.Clone(exactRawHash[:])
	if !bytes.Equal(first.Sha256Checksum, expectedChecksum) {
		t.Fatal("genesis provider checksum does not bind the exact retained genesis bytes")
	}

	first.GenesisDoc.GenesisTime = time.Time{}
	first.GenesisDoc.Validators[0].Address[0] ^= 0xff
	first.GenesisDoc.Validators[0].PubKey.Bytes()[0] ^= 0xff
	first.GenesisDoc.AppState[0] ^= 0xff
	first.GenesisDoc.ConsensusParams.Validator.PubKeyTypes[0] = "mutated"
	first.Sha256Checksum[0] ^= 0xff

	second, err := provider()
	if err != nil {
		t.Fatal(err)
	}
	if !second.GenesisDoc.GenesisTime.Equal(expectedTime) ||
		!bytes.Equal(second.GenesisDoc.Validators[0].Address, expectedAddress) ||
		!bytes.Equal(second.GenesisDoc.Validators[0].PubKey.Bytes(), expectedPublicKey) ||
		!bytes.Equal(second.GenesisDoc.AppState, expectedAppState) ||
		second.GenesisDoc.ConsensusParams.Validator.PubKeyTypes[0] != expectedKeyType ||
		!bytes.Equal(second.Sha256Checksum, expectedChecksum) {
		t.Fatal("genesis provider leaked mutable state across calls")
	}
}

func TestRuntimeBindingRejectsUnverifiedSigningState(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	forged, err := cmtjson.Marshal(privval.FilePVLastSignState{
		Height:    1,
		Round:     0,
		Step:      3,
		Signature: make([]byte, 64),
		SignBytes: []byte{1, 2, 3},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fixture.files.SigningStatePath, forged, 0o600); err != nil {
		t.Fatal(err)
	}
	fixture.digests.SigningStateSHA256 = fileSHA256(t, fixture.files.SigningStatePath)
	if _, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("forged signing-state error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestRuntimeBindingDetectsPostBindingMutationBeforeStart(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(fixture.files.GenesisPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fixture.files.GenesisPath, body, 0o600); err != nil {
		t.Fatal(err)
	}
	changedTime := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(fixture.files.GenesisPath, changedTime, changedTime); err != nil {
		t.Fatal(err)
	}
	lease := newSerialTestLease()
	if err := runInProcessNode(context.Background(), binding, lease); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("post-binding mutation error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestRuntimeBindingRejectsReplacedRetainedDirectoryEntry(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatal(err)
	}
	defer binding.close()
	configPath := filepath.Join(fixture.root, "config")
	movedPath := filepath.Join(fixture.root, "config-retained")
	if err := os.Rename(configPath, movedPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(configPath, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := binding.verifyUnchanged(); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("replaced config directory error = %v, want ErrUnsafeNodeConfig", err)
	}
}

func TestDurableValidatorPersistsAndRechecksExactHRSBeforeReturning(t *testing.T) {
	t.Parallel()
	fixture := newRuntimeFixture(t)
	binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatal(err)
	}
	vote := &cmtproto.Vote{
		Type:      cmtproto.PrevoteType,
		Height:    1,
		Round:     0,
		Timestamp: time.Unix(2, 0).UTC(),
	}
	if err := binding.privValidator.SignVote(app.CanonicalChainID, vote, false); err != nil {
		t.Fatal(err)
	}
	if len(vote.Signature) == 0 {
		t.Fatal("durable signer returned without a signature")
	}
	body, err := os.ReadFile(fixture.files.SigningStatePath)
	if err != nil {
		t.Fatal(err)
	}
	state, err := parseBoundSigningState(body)
	if err != nil {
		t.Fatal(err)
	}
	if state.Height != vote.Height || state.Round != vote.Round || state.Step != signingStepPrevote || !bytes.Equal(state.Signature, vote.Signature) {
		t.Fatalf("persisted signing state does not match returned vote: %#v", state)
	}
	if err := validateSigningStateProof(state, binding.privValidator.public); err != nil {
		t.Fatal(err)
	}
	if err := binding.verifyImmutableRuntimeAnchors(); err != nil {
		t.Fatalf("immutable runtime anchors rejected a legitimate signing-state replacement: %v", err)
	}
	if err := binding.verifyUnchanged(); !errors.Is(err, ErrUnsafeNodeConfig) {
		t.Fatalf("full pre-start binding accepted a changed signing state: %v", err)
	}
	conflict := *vote
	conflict.BlockID.Hash = bytes.Repeat([]byte{0x42}, sha256.Size)
	conflict.Signature = nil
	if err := binding.privValidator.SignVote(app.CanonicalChainID, &conflict, false); err == nil {
		t.Fatal("durable signer accepted conflicting content at the same HRS")
	}
	binding.close()

	fixture.digests = runtimeDigests(t, fixture.files)
	restarted, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatalf("restart rejected durable signing proof: %v", err)
	}
	restarted.close()
}

func TestDurableValidatorVoteExtensionPolicyFailsClosed(t *testing.T) {
	t.Parallel()
	for name, mutate := range map[string]func(*cmtproto.Vote){
		"extension":           func(vote *cmtproto.Vote) { vote.Extension = []byte("forbidden") },
		"extension signature": func(vote *cmtproto.Vote) { vote.ExtensionSignature = []byte("forbidden") },
	} {
		name, mutate := name, mutate
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			fixture := newRuntimeFixture(t)
			binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
			if err != nil {
				t.Fatal(err)
			}
			defer binding.close()
			vote := &cmtproto.Vote{Type: cmtproto.PrevoteType, Height: 1, Round: 0, Timestamp: time.Unix(2, 0).UTC()}
			mutate(vote)
			if err := binding.privValidator.SignVote(app.CanonicalChainID, vote, false); err == nil {
				t.Fatal("durable signer accepted extension material while extension signing was disabled")
			}
			if binding.privValidator.state.Height != 0 {
				t.Fatal("rejected extension material advanced durable HRS state")
			}
		})
	}

	// CometBFT v1 passes the extension-signing domain separately. The D1A
	// validator rejects it even when the vote carries no extension bytes yet.
	fixture := newRuntimeFixture(t)
	binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatal(err)
	}
	defer binding.close()
	precommit := &cmtproto.Vote{
		Type:      cmtproto.PrecommitType,
		Height:    1,
		Round:     0,
		Timestamp: time.Unix(2, 0).UTC(),
		BlockID: cmtproto.BlockID{
			Hash: bytes.Repeat([]byte{0x11}, sha256.Size),
			PartSetHeader: cmtproto.PartSetHeader{
				Total: 1,
				Hash:  bytes.Repeat([]byte{0x22}, sha256.Size),
			},
		},
	}
	if err := binding.privValidator.SignVote(app.CanonicalChainID, precommit, true); err == nil {
		t.Fatal("durable signer accepted the disabled vote-extension signing domain")
	}
	if len(precommit.Signature) != 0 || len(precommit.ExtensionSignature) != 0 || binding.privValidator.state.Height != 0 {
		t.Fatal("rejected vote-extension signing changed signature or durable HRS state")
	}
}

func TestRealCometNodeFinalizesAndRestartsFromIndentedGenesis(t *testing.T) {
	fixture := newRuntimeFixture(t)
	runFixtureThroughInheritedOperator(t, fixture, 4*time.Second, false)
	firstState := loadFixtureApplicationState(t, fixture)
	if firstState.Height < 1 {
		t.Fatalf("first run finalized height = %d, want at least one", firstState.Height)
	}

	fixture.digests = runtimeDigests(t, fixture.files)
	runFixtureThroughInheritedOperator(t, fixture, 4*time.Second, false)
	secondState := loadFixtureApplicationState(t, fixture)
	if secondState.Height <= firstState.Height {
		t.Fatalf("restart height = %d, want greater than %d", secondState.Height, firstState.Height)
	}
}

func TestRealCometRequestedStopAfterGrantedOperationEmitsStoppedEvidence(t *testing.T) {
	fixture := newRuntimeFixture(t)
	evidence := runFixtureThroughInheritedOperator(t, fixture, 10*time.Second, true)
	if evidence.SigningHRS.Height < evidence.Checkpoint.Height || evidence.SigningHRS.Height-evidence.Checkpoint.Height > 1 {
		t.Fatalf("stopped signing HRS is not adjacent to checkpoint: %#v", evidence)
	}
}

func TestRunningNodeStopsWhenAnImmutableRuntimeInputChanges(t *testing.T) {
	fixture := newRuntimeFixture(t)
	binding, err := bindRuntimeFiles(fixture.root, fixture.files, fixture.digests)
	if err != nil {
		t.Fatal(err)
	}
	lease := newSerialTestLease()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	result := make(chan error, 1)
	go func() {
		result <- runInProcessNode(ctx, binding, lease)
	}()

	deadline := time.Now().Add(3 * time.Second)
	for {
		connection, dialError := net.DialTimeout("tcp", "127.0.0.1:27657", 50*time.Millisecond)
		if dialError == nil {
			_ = connection.Close()
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("loopback RPC did not become reachable: %v", dialError)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err := os.Chmod(fixture.files.GenesisPath, 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-result:
		if !errors.Is(err, ErrUnsafeNodeConfig) {
			t.Fatalf("runtime-input drift error = %v, want ErrUnsafeNodeConfig", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("node did not stop after immutable runtime-input drift")
	}
}

func TestLeaseGuardRechecksEverySigningOperation(t *testing.T) {
	t.Parallel()
	lease := &testLease{done: make(chan struct{})}
	signer := &testPrivValidator{}
	guarded := &leaseGuardedPrivValidator{inner: signer, lease: lease}
	if _, err := guarded.GetPubKey(); err != nil {
		t.Fatal(err)
	}
	if err := guarded.SignVote(nodeTestChainID, &cmtproto.Vote{}, false); err != nil {
		t.Fatal(err)
	}
	if err := guarded.SignProposal(nodeTestChainID, &cmtproto.Proposal{}); err != nil {
		t.Fatal(err)
	}
	if lease.checks != 3 || signer.votes != 1 || signer.proposals != 1 {
		t.Fatalf("checks=%d votes=%d proposals=%d, want 3/1/1", lease.checks, signer.votes, signer.proposals)
	}
	lease.err = errors.New("expired")
	if err := guarded.SignVote(nodeTestChainID, &cmtproto.Vote{}, false); !errors.Is(err, ErrSigningLeaseEnded) {
		t.Fatalf("expired lease error = %v, want ErrSigningLeaseEnded", err)
	}
	if signer.votes != 1 {
		t.Fatal("inner signer was called after lease expiry")
	}
}

func TestLeaseGuardHardRejectsArbitraryBytesWithoutLeaseOrInnerCall(t *testing.T) {
	t.Parallel()
	lease := &testLease{done: make(chan struct{})}
	signer := &testPrivValidator{}
	guarded := &leaseGuardedPrivValidator{inner: signer, lease: lease}
	if signature, err := guarded.SignBytes([]byte("forbidden")); !errors.Is(err, ErrArbitrarySigningDisabled) || signature != nil {
		t.Fatalf("SignBytes result = %x, %v; want nil, ErrArbitrarySigningDisabled", signature, err)
	}
	if lease.checks != 0 || signer.bytes != 0 {
		t.Fatalf("SignBytes reached lease or inner signer: checks=%d inner=%d", lease.checks, signer.bytes)
	}
}

func TestLeaseRevocationCannotRaceBetweenGuardAndSignature(t *testing.T) {
	t.Parallel()
	lease := newSerialTestLease()
	signer := &blockingTestPrivValidator{
		started: make(chan struct{}),
		release: make(chan struct{}),
	}
	guarded := &leaseGuardedPrivValidator{inner: signer, lease: lease}
	signResult := make(chan error, 1)
	go func() {
		signResult <- guarded.SignVote(nodeTestChainID, &cmtproto.Vote{}, false)
	}()
	<-signer.started

	revokeAttempted := make(chan struct{})
	revokeDone := make(chan struct{})
	go func() {
		close(revokeAttempted)
		lease.revoke()
		close(revokeDone)
	}()
	<-revokeAttempted
	select {
	case <-revokeDone:
		t.Fatal("revocation linearized while a guarded signature was in flight")
	default:
	}

	close(signer.release)
	if err := <-signResult; err != nil {
		t.Fatal(err)
	}
	<-revokeDone
	if signer.votes != 1 {
		t.Fatalf("completed signatures = %d, want 1", signer.votes)
	}
	if err := guarded.SignVote(nodeTestChainID, &cmtproto.Vote{}, false); !errors.Is(err, ErrSigningLeaseEnded) {
		t.Fatalf("post-revocation signature error = %v, want ErrSigningLeaseEnded", err)
	}
	if signer.votes != 1 {
		t.Fatal("inner signer ran after revocation linearized")
	}
}

func TestSigningAuthorityRequiresOneSynchronousCallback(t *testing.T) {
	t.Parallel()
	for name, lease := range map[string]*callbackProtocolTestLease{
		"missing":   {mode: "missing", done: make(chan struct{})},
		"duplicate": {mode: "duplicate", done: make(chan struct{})},
		"late":      {mode: "late", done: make(chan struct{})},
	} {
		lease := lease
		t.Run(name, func(t *testing.T) {
			calls := 0
			if err := withSigningAuthority(lease, func() error { calls++; return nil }); !errors.Is(err, ErrSigningLeaseEnded) {
				t.Fatalf("callback protocol error = %v, want ErrSigningLeaseEnded", err)
			}
			if lease.late != nil {
				_ = lease.late()
			}
			expectedCalls := 0
			if name == "duplicate" {
				expectedCalls = 1
			}
			if calls != expectedCalls {
				t.Fatalf("operation calls = %d, want %d", calls, expectedCalls)
			}
		})
	}
}

func TestInheritedSigningGateFailsClosedOnMismatchedResponse(t *testing.T) {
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
	nodeGate := os.NewFile(uintptr(descriptors[0]), "test-node-gate")
	operatorGate := os.NewFile(uintptr(descriptors[1]), "test-operator-gate")
	lifetime, lifetimeAuthority, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer nodeGate.Close()
	defer operatorGate.Close()
	defer lifetime.Close()
	defer lifetimeAuthority.Close()
	digest := strings.Repeat("a", sha256.Size*2)
	lease, err := newInheritedSigningLease(nodeGate, bufio.NewReader(nodeGate), lifetime, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.close()
	operatorResult := make(chan error, 1)
	go func() {
		reader := bufio.NewReader(operatorGate)
		if _, err := readOperatorLine(reader); err != nil {
			operatorResult <- err
			return
		}
		body, err := json.Marshal(operatorGateResponse{
			SchemaVersion: 2, Kind: operatorGateResponseKind, Status: operatorGateStatusGranted,
			Sequence: 2, CapsuleSHA256: digest,
		})
		if err == nil {
			err = writeOperatorFrame(operatorGate, append(body, '\n'))
		}
		operatorResult <- err
	}()
	operationCalls := 0
	if err := lease.WithSigningAuthority(func() error { operationCalls++; return nil }); !errors.Is(err, ErrSigningLeaseEnded) {
		t.Fatalf("mismatched response error = %v, want ErrSigningLeaseEnded", err)
	}
	if err := <-operatorResult; err != nil {
		t.Fatal(err)
	}
	if operationCalls != 0 {
		t.Fatal("operation ran after a mismatched operator response")
	}
	select {
	case <-lease.Done():
	default:
		t.Fatal("mismatched operator response did not revoke the signing lease")
	}
}

type testLease struct {
	done   chan struct{}
	err    error
	checks int
}

type callbackProtocolTestLease struct {
	mode string
	done chan struct{}
	late func() error
}

func (lease *callbackProtocolTestLease) WithSigningAuthority(operation func() error) error {
	switch lease.mode {
	case "missing":
		return nil
	case "duplicate":
		if err := operation(); err != nil {
			return err
		}
		return operation()
	case "late":
		lease.late = operation
		return nil
	default:
		return errors.New("unknown callback test mode")
	}
}

func (lease *callbackProtocolTestLease) Done() <-chan struct{} {
	return lease.done
}

func (lease *testLease) WithSigningAuthority(operation func() error) error {
	lease.checks++
	if lease.err != nil {
		return lease.err
	}
	return operation()
}

func (lease *testLease) Done() <-chan struct{} {
	return lease.done
}

type testPrivValidator struct {
	votes     int
	proposals int
	bytes     int
}

type serialTestLease struct {
	mu      sync.Mutex
	revoked bool
	done    chan struct{}
}

func newSerialTestLease() *serialTestLease {
	return &serialTestLease{done: make(chan struct{})}
}

func (lease *serialTestLease) WithSigningAuthority(operation func() error) error {
	lease.mu.Lock()
	defer lease.mu.Unlock()
	if lease.revoked {
		return errors.New("revoked")
	}
	return operation()
}

func (lease *serialTestLease) Done() <-chan struct{} {
	return lease.done
}

func (lease *serialTestLease) revoke() {
	lease.mu.Lock()
	defer lease.mu.Unlock()
	if !lease.revoked {
		lease.revoked = true
		close(lease.done)
	}
}

type blockingTestPrivValidator struct {
	started chan struct{}
	release chan struct{}
	votes   int
}

func (*blockingTestPrivValidator) GetPubKey() (crypto.PubKey, error) {
	return nil, nil
}

func (signer *blockingTestPrivValidator) SignVote(string, *cmtproto.Vote, bool) error {
	close(signer.started)
	<-signer.release
	signer.votes++
	return nil
}

func (*blockingTestPrivValidator) SignProposal(string, *cmtproto.Proposal) error {
	return nil
}

func (*blockingTestPrivValidator) SignBytes([]byte) ([]byte, error) {
	return nil, nil
}

func (*testPrivValidator) GetPubKey() (crypto.PubKey, error) {
	return nil, nil
}

func (signer *testPrivValidator) SignVote(string, *cmtproto.Vote, bool) error {
	signer.votes++
	return nil
}

func (signer *testPrivValidator) SignProposal(string, *cmtproto.Proposal) error {
	signer.proposals++
	return nil
}

func (signer *testPrivValidator) SignBytes([]byte) ([]byte, error) {
	signer.bytes++
	return nil, nil
}

type runtimeFixture struct {
	root                 string
	files                runtimeFiles
	digests              runtimeFileDigests
	appState             []byte
	consensusFingerprint string
	nodeID               string
}

func newRuntimeFixture(t *testing.T) runtimeFixture {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(root, 0o700); err != nil {
		t.Fatal(err)
	}
	cmtconfig.EnsureRoot(root)
	config, err := newLoopbackConfig(root)
	if err != nil {
		t.Fatal(err)
	}
	validator, err := privval.GenFilePV(config.PrivValidatorKeyFile(), config.PrivValidatorStateFile(), nil)
	if err != nil {
		t.Fatal(err)
	}
	validator.Save()
	validatorPublicKey, err := validator.GetPubKey()
	if err != nil {
		t.Fatal(err)
	}
	nodeKey, err := p2p.LoadOrGenNodeKey(config.NodeKeyFile())
	if err != nil {
		t.Fatal(err)
	}
	if samePublicKey(nodeKey.PubKey(), validatorPublicKey) {
		t.Fatal("generated node and validator keys unexpectedly match")
	}
	appState, err := app.CanonicalGenesisAppState(validatorPublicKey.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	consensusFingerprint, err := app.ConsensusPublicKeyFingerprint(validatorPublicKey.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	genesis := &cmtTypes.GenesisDoc{
		GenesisTime:     time.Unix(1, 0).UTC(),
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		ConsensusParams: cmtTypes.DefaultConsensusParams(),
		Validators: []cmtTypes.GenesisValidator{{
			Address: validatorPublicKey.Address(),
			PubKey:  validatorPublicKey,
			Power:   1,
			Name:    "agng-aen-d1a-single-validator",
		}},
		AppState: json.RawMessage(appState),
	}
	if err := genesis.ValidateAndComplete(); err != nil {
		t.Fatal(err)
	}
	if err := genesis.SaveAs(config.GenesisFile()); err != nil {
		t.Fatal(err)
	}
	files := runtimeFiles{
		GenesisPath:      config.GenesisFile(),
		NodeKeyPath:      config.NodeKeyFile(),
		ValidatorKeyPath: config.PrivValidatorKeyFile(),
		SigningStatePath: config.PrivValidatorStateFile(),
	}
	for _, path := range []string{files.GenesisPath, files.NodeKeyPath, files.ValidatorKeyPath, files.SigningStatePath} {
		if err := os.Chmod(path, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return runtimeFixture{
		root: root, files: files, digests: runtimeDigests(t, files), appState: appState,
		consensusFingerprint: consensusFingerprint, nodeID: string(nodeKey.ID()),
	}
}

func runtimeDigests(t *testing.T, files runtimeFiles) runtimeFileDigests {
	t.Helper()
	return runtimeFileDigests{
		GenesisSHA256:      fileSHA256(t, files.GenesisPath),
		NodeKeySHA256:      fileSHA256(t, files.NodeKeyPath),
		ValidatorKeySHA256: fileSHA256(t, files.ValidatorKeyPath),
		SigningStateSHA256: fileSHA256(t, files.SigningStatePath),
	}
}

func fileSHA256(t *testing.T, path string) string {
	t.Helper()
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(body)
	return hex.EncodeToString(digest[:])
}

func loadFixtureApplicationState(t *testing.T, fixture runtimeFixture) app.State {
	t.Helper()
	application, err := app.NewApplication(app.Config{
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		GenesisAppState: fixture.appState,
		StateRoot:       mustOpenTestRoot(t, filepath.Join(fixture.root, "data")),
		StateName:       applicationStateName,
	})
	if err != nil {
		t.Fatal(err)
	}
	return application.State()
}

func mustOpenTestRoot(t *testing.T, path string) *os.Root {
	t.Helper()
	root, err := os.OpenRoot(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Close(); err != nil {
			t.Error(err)
		}
	})
	return root
}

func runFixtureThroughInheritedOperator(t *testing.T, fixture runtimeFixture, duration time.Duration, stopAfterFirstGranted bool) stoppedEvidenceMessage {
	t.Helper()
	descriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, descriptor := range descriptors {
		if err := syscall.SetNonblock(descriptor, true); err != nil {
			t.Fatal(err)
		}
	}
	nodeGate := os.NewFile(uintptr(descriptors[0]), "test-node-operator-gate")
	operatorGate := os.NewFile(uintptr(descriptors[1]), "test-operator-node-gate")
	evidenceDescriptors, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if err != nil {
		_ = nodeGate.Close()
		_ = operatorGate.Close()
		t.Fatal(err)
	}
	for _, descriptor := range evidenceDescriptors {
		if err := syscall.SetNonblock(descriptor, true); err != nil {
			t.Fatal(err)
		}
	}
	nodeEvidence := os.NewFile(uintptr(evidenceDescriptors[0]), "test-node-stopped-evidence")
	operatorEvidence := os.NewFile(uintptr(evidenceDescriptors[1]), "test-operator-stopped-evidence")
	lifetime, lifetimeAuthority, err := os.Pipe()
	if err != nil {
		_ = nodeGate.Close()
		_ = operatorGate.Close()
		_ = nodeEvidence.Close()
		_ = operatorEvidence.Close()
		t.Fatal(err)
	}
	defer lifetime.Close()
	defer lifetimeAuthority.Close()
	defer nodeGate.Close()
	defer operatorGate.Close()
	defer nodeEvidence.Close()
	defer operatorEvidence.Close()

	runtimeInstanceID, err := provision.DeriveRuntimeInstanceID(
		fixture.digests.GenesisSHA256,
		fixture.consensusFingerprint,
		fixture.nodeID,
	)
	if err != nil {
		t.Fatal(err)
	}
	capsule := operatorActivationCapsule{
		SchemaVersion:                       operatorCapsuleSchema,
		Kind:                                operatorCapsuleKind,
		RuntimeRoot:                         fixture.root,
		RuntimeInstanceID:                   runtimeInstanceID,
		RegistryID:                          "runtime-registry-0001",
		LeaseID:                             "signing-lease-0001",
		ChainID:                             app.CanonicalChainID,
		GenesisSHA256:                       fixture.digests.GenesisSHA256,
		GenesisAppHashSHA256:                hex.EncodeToString(app.GenesisHash(app.CanonicalChainID, app.CanonicalInitialHeight, fixture.appState)),
		CandidateIdentitySHA256:             strings.Repeat("b", sha256.Size*2),
		SourceCommit:                        strings.Repeat("c", 40),
		SourceTree:                          strings.Repeat("d", 40),
		BinarySHA256:                        strings.Repeat("e", sha256.Size*2),
		NodeKeySHA256:                       fixture.digests.NodeKeySHA256,
		ValidatorKeySHA256:                  fixture.digests.ValidatorKeySHA256,
		SigningStateSHA256:                  fixture.digests.SigningStateSHA256,
		ConsensusPublicKeyFingerprintSHA256: fixture.consensusFingerprint,
		ProcessPID:                          os.Getpid(),
		ProcessIdentitySHA256:               strings.Repeat("6", sha256.Size*2),
		Nonce:                               strings.Repeat("a", sha256.Size*2),
		ActivationAuthority:                 operatorCapsuleAuthority,
	}
	capsuleBytes, err := json.Marshal(capsule)
	if err != nil {
		t.Fatal(err)
	}
	var stopOnce sync.Once
	requestStop := func() { stopOnce.Do(func() { _ = lifetimeAuthority.Close() }) }
	serverResult := make(chan error, 1)
	go func() {
		serverResult <- serveTestOperatorGate(operatorGate, capsuleBytes, func() {
			if !stopAfterFirstGranted {
				return
			}
			connection, dialError := net.DialTimeout("tcp", "127.0.0.1:27657", 100*time.Millisecond)
			if dialError != nil {
				return
			}
			_ = connection.Close()
			requestStop()
		})
	}()
	evidenceResult := make(chan struct {
		frame []byte
		err   error
	}, 1)
	go func() {
		frame, err := readOperatorLine(bufio.NewReaderSize(operatorEvidence, maxStoppedEvidenceBytes))
		if err == nil {
			digest := sha256.Sum256(frame)
			ack, marshalErr := json.Marshal(operatorStoppedEvidenceAck{
				SchemaVersion:          operatorStoppedAckSchema,
				Kind:                   operatorStoppedAckKind,
				Status:                 operatorStoppedAckStatus,
				CanonicalMessageSHA256: hex.EncodeToString(digest[:]),
				ActivationAuthority:    "NONE",
			})
			if marshalErr != nil {
				err = marshalErr
			} else if err = writeOperatorFrame(operatorEvidence, append(ack, '\n')); err == nil {
				err = syscall.Shutdown(int(operatorEvidence.Fd()), syscall.SHUT_WR)
			}
		}
		evidenceResult <- struct {
			frame []byte
			err   error
		}{frame: frame, err: err}
	}()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stopTimer := time.AfterFunc(duration, requestStop)
	defer stopTimer.Stop()
	runError := runFromOperatorChannels(ctx, nodeGate, lifetime, nodeEvidence)
	_ = nodeGate.Close()
	_ = nodeEvidence.Close()
	evidenceObserved := <-evidenceResult
	evidenceFrame := append(bytes.Clone(evidenceObserved.frame), '\n')
	evidenceError := evidenceObserved.err
	serverError := <-serverResult
	if serverError != nil {
		t.Fatalf("operator protocol error: %v", serverError)
	}
	if runError != ErrOperatorRequestedStop {
		t.Fatalf("inherited-channel run error = %v, want exact ErrOperatorRequestedStop", runError)
	}
	if evidenceError != nil || len(evidenceFrame) < 2 || len(evidenceFrame) > maxStoppedEvidenceBytes || evidenceFrame[len(evidenceFrame)-1] != '\n' || bytes.Contains(evidenceFrame[:len(evidenceFrame)-1], []byte{'\n'}) {
		t.Fatalf("stopped evidence frame is not exact: bytes=%d error=%v", len(evidenceFrame), evidenceError)
	}
	var evidence stoppedEvidenceMessage
	if err := json.Unmarshal(evidenceFrame[:len(evidenceFrame)-1], &evidence); err != nil {
		t.Fatal(err)
	}
	capsuleDigest := sha256.Sum256(capsuleBytes)
	if evidence.SchemaVersion != stoppedEvidenceSchema || evidence.Kind != stoppedEvidenceKind || evidence.ProcessPID != os.Getpid() || evidence.ProcessIdentitySHA256 != capsule.ProcessIdentitySHA256 || evidence.CapsuleSHA256 != hex.EncodeToString(capsuleDigest[:]) || evidence.ActivationNonceSHA256 != capsule.Nonce || evidence.RuntimeInstanceID != capsule.RuntimeInstanceID || evidence.ChainID != capsule.ChainID || evidence.GenesisSHA256 != capsule.GenesisSHA256 || evidence.GenesisAppHashSHA256 != capsule.GenesisAppHashSHA256 || evidence.ConsensusPublicKeyFingerprintSHA256 != capsule.ConsensusPublicKeyFingerprintSHA256 {
		t.Fatalf("stopped evidence identity mismatch: %#v", evidence)
	}
	return evidence
}

func serveTestOperatorGate(gate *os.File, capsuleBytes []byte, afterGranted func()) error {
	capsuleDigest := sha256.Sum256(capsuleBytes)
	capsuleSHA256 := hex.EncodeToString(capsuleDigest[:])
	if err := writeOperatorFrame(gate, append(bytes.Clone(capsuleBytes), '\n')); err != nil {
		return err
	}
	reader := bufio.NewReaderSize(gate, operatorMessageMaxBytes)
	var activeSequence uint64
	var completed uint64
	for {
		body, err := readOperatorLine(reader)
		if err != nil {
			if errors.Is(err, io.EOF) || completed > 0 {
				if activeSequence != 0 {
					return errors.New("operator stream ended with an active signing sequence")
				}
				return nil
			}
			return err
		}
		var request operatorGateRequest
		if err := json.Unmarshal(body, &request); err != nil {
			return err
		}
		status := ""
		switch request.Phase {
		case "BEGIN":
			if activeSequence != 0 || request.Sequence != completed+1 || request.OperationState != "PENDING" {
				return fmt.Errorf("invalid BEGIN sequence %#v", request)
			}
			activeSequence = request.Sequence
			status = operatorGateStatusGranted
		case "END":
			if activeSequence == 0 || request.Sequence != activeSequence || (request.OperationState != "SUCCEEDED" && request.OperationState != "FAILED") {
				return fmt.Errorf("invalid END sequence %#v", request)
			}
			completed = activeSequence
			activeSequence = 0
			status = operatorGateStatusComplete
		default:
			return fmt.Errorf("invalid signing phase %q", request.Phase)
		}
		if request.SchemaVersion != 2 || request.Kind != operatorGateRequestKind || request.CapsuleSHA256 != capsuleSHA256 {
			return errors.New("operator signing request identity mismatch")
		}
		response, err := json.Marshal(operatorGateResponse{
			SchemaVersion: 2,
			Kind:          operatorGateResponseKind,
			Status:        status,
			Sequence:      request.Sequence,
			CapsuleSHA256: capsuleSHA256,
		})
		if err != nil {
			return err
		}
		if err := writeOperatorFrame(gate, append(response, '\n')); err != nil {
			return err
		}
		if status == operatorGateStatusGranted && afterGranted != nil {
			afterGranted()
		}
	}
}
