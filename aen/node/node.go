// Package aennode provides fail-closed in-process CometBFT wiring for the AEN
// D1A bootstrap composition. It never creates keys and starts only from fixed
// inherited operator channels.
package aennode

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	cmtproto "github.com/cometbft/cometbft/api/cometbft/types/v1"
	cmtconfig "github.com/cometbft/cometbft/config"
	"github.com/cometbft/cometbft/crypto"
	cmtlog "github.com/cometbft/cometbft/libs/log"
	cmtNode "github.com/cometbft/cometbft/node"
	"github.com/cometbft/cometbft/proxy"
	cmtTypes "github.com/cometbft/cometbft/types"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

const (
	DefaultRPCListenAddress   = "tcp://127.0.0.1:27657"
	DefaultP2PListenAddress   = "tcp://127.0.0.1:27656"
	runtimeAnchorPollInterval = 100 * time.Millisecond
)

var ErrUnsafeNodeConfig = errors.New("unsafe AEN D1A CometBFT configuration")

var ErrSigningLeaseEnded = errors.New("AEN D1A signer lease ended")

// ErrOperatorRequestedStop is returned only when an inherited node session
// stops cleanly because its FD4 operator lifetime ended first. The stop may
// linearize before start or while the node is running.
var ErrOperatorRequestedStop = errors.New("AEN D1A operator requested stop")

var ErrArbitrarySigningDisabled = errors.New("AEN D1A arbitrary-byte signing is disabled")

// newLoopbackConfig returns a node configuration that can serve only numeric
// loopback RPC/P2P, cannot discover peers, and cannot retain transactions.
func newLoopbackConfig(root string) (*cmtconfig.Config, error) {
	if root == "" || !filepath.IsAbs(root) {
		return nil, fmt.Errorf("%w: root must be absolute", ErrUnsafeNodeConfig)
	}
	config := cmtconfig.DefaultConfig().SetRoot(filepath.Clean(root))
	paths := physicalMutablePathPolicy(config.RootDir)
	config.Moniker = "agng-aen-d1a-single-validator"
	config.ProxyApp = "agng-aen-in-process"
	config.DBBackend = "pebbledb"
	config.DBPath = paths.databaseDirectory
	config.PrivValidatorListenAddr = ""

	config.RPC.ListenAddress = DefaultRPCListenAddress
	config.RPC.CORSAllowedOrigins = nil
	config.RPC.Unsafe = false
	config.RPC.PprofListenAddress = ""
	config.GRPC.ListenAddress = ""
	config.GRPC.VersionService.Enabled = false
	config.GRPC.BlockService.Enabled = false
	config.GRPC.BlockResultsService.Enabled = false
	config.GRPC.Privileged.ListenAddress = ""
	config.GRPC.Privileged.PruningService.Enabled = false

	config.P2P.ListenAddress = DefaultP2PListenAddress
	config.P2P.ExternalAddress = ""
	config.P2P.AddrBook = paths.addressBookFile
	config.P2P.Seeds = ""
	config.P2P.PersistentPeers = ""
	config.P2P.UnconditionalPeerIDs = ""
	config.P2P.PrivatePeerIDs = ""
	config.P2P.PexReactor = false
	config.P2P.SeedMode = false
	config.P2P.MaxNumInboundPeers = 0
	config.P2P.MaxNumOutboundPeers = 0

	// Private canary-only mempool: admit at most one local transaction into a
	// proposal without P2P gossip. Application CheckTx still rejects every
	// non-canary payload. Broadcast remains false (loopback RPC only).
	config.Mempool.Type = cmtconfig.MempoolTypeFlood
	config.Mempool.Recheck = false
	config.Mempool.RecheckTimeout = time.Second
	config.Mempool.Broadcast = false
	config.Mempool.WalPath = ""
	config.Mempool.Size = 1
	config.Mempool.MaxTxsBytes = 1024
	config.Mempool.CacheSize = 2
	config.Mempool.MaxTxBytes = 1024
	config.Mempool.KeepInvalidTxsInCache = false
	config.Mempool.ExperimentalMaxGossipConnectionsToPersistentPeers = 0
	config.Mempool.ExperimentalMaxGossipConnectionsToNonPersistentPeers = 0

	config.StateSync.Enable = false
	config.BlockSync.Version = "v0"
	config.Consensus.CreateEmptyBlocks = true
	config.Consensus.CreateEmptyBlocksInterval = 0
	config.Consensus.WalPath = paths.consensusWALFile
	config.TxIndex.Indexer = "null"
	config.Instrumentation.Prometheus = false
	config.Instrumentation.PrometheusListenAddr = "127.0.0.1:27660"
	config.Storage.DiscardABCIResponses = false
	config.Storage.Compact = false
	config.Storage.CompactionInterval = 1000
	config.Storage.ExperimentalKeyLayout = "v1"
	config.Storage.Pruning.Interval = cmtconfig.DefaultPruningInterval
	config.Storage.Pruning.DataCompanion.Enabled = false
	config.Storage.Pruning.DataCompanion.InitialBlockRetainHeight = 0
	config.Storage.Pruning.DataCompanion.InitialBlockResultsRetainHeight = 0

	if err := validateLoopbackConfigWithPaths(config, paths); err != nil {
		return nil, err
	}
	return config, nil
}

// validateLoopbackConfig fails closed if a mutable CometBFT config broadens
// D1A's network, signer, peer, mempool, query-index, or metrics boundary.
func validateLoopbackConfig(config *cmtconfig.Config) error {
	if config == nil {
		return fmt.Errorf("%w: config is nil", ErrUnsafeNodeConfig)
	}
	return validateLoopbackConfigWithPaths(config, physicalMutablePathPolicy(config.RootDir))
}

func validateLoopbackConfigWithPaths(config *cmtconfig.Config, paths mutablePathPolicy) error {
	if config == nil {
		return fmt.Errorf("%w: config is nil", ErrUnsafeNodeConfig)
	}
	if config.RPC == nil || config.GRPC == nil || config.GRPC.VersionService == nil || config.GRPC.BlockService == nil || config.GRPC.BlockResultsService == nil || config.GRPC.Privileged == nil || config.GRPC.Privileged.PruningService == nil || config.P2P == nil || config.Mempool == nil || config.StateSync == nil || config.BlockSync == nil || config.Consensus == nil || config.Storage == nil || config.Storage.Pruning == nil || config.Storage.Pruning.DataCompanion == nil || config.TxIndex == nil || config.Instrumentation == nil {
		return fmt.Errorf("%w: required config section is nil", ErrUnsafeNodeConfig)
	}
	if !filepath.IsAbs(config.RootDir) {
		return fmt.Errorf("%w: root is not absolute", ErrUnsafeNodeConfig)
	}
	if paths.databaseDirectory == "" || paths.addressBookFile == "" || paths.consensusWALFile == "" ||
		!filepath.IsAbs(paths.databaseDirectory) || !filepath.IsAbs(paths.addressBookFile) || !filepath.IsAbs(paths.consensusWALFile) ||
		config.DBPath != paths.databaseDirectory || config.DBDir() != paths.databaseDirectory ||
		config.P2P.AddrBook != paths.addressBookFile || config.P2P.AddrBookFile() != paths.addressBookFile ||
		config.Consensus.WalPath != paths.consensusWALFile || config.Consensus.WalFile() != paths.consensusWALFile {
		return fmt.Errorf("%w: mutable CometBFT paths are not bound to the exact runtime directories", ErrUnsafeNodeConfig)
	}
	if err := validateTCPNumericLoopback(config.RPC.ListenAddress); err != nil {
		return fmt.Errorf("%w: RPC address: %v", ErrUnsafeNodeConfig, err)
	}
	if config.RPC.ListenAddress != DefaultRPCListenAddress {
		return fmt.Errorf("%w: RPC address differs from the frozen D1A endpoint", ErrUnsafeNodeConfig)
	}
	if err := validateTCPNumericLoopback(config.P2P.ListenAddress); err != nil {
		return fmt.Errorf("%w: P2P address: %v", ErrUnsafeNodeConfig, err)
	}
	if config.P2P.ListenAddress != DefaultP2PListenAddress {
		return fmt.Errorf("%w: P2P address differs from the frozen D1A endpoint", ErrUnsafeNodeConfig)
	}
	if config.ProxyApp != "agng-aen-in-process" || config.DBBackend != "pebbledb" || config.FilterPeers {
		return fmt.Errorf("%w: base application or database policy mismatch", ErrUnsafeNodeConfig)
	}
	if config.RPC.Unsafe || len(config.RPC.CORSAllowedOrigins) != 0 || config.RPC.PprofListenAddress != "" || config.RPC.TLSCertFile != "" || config.RPC.TLSKeyFile != "" {
		return fmt.Errorf("%w: RPC extensions must remain disabled", ErrUnsafeNodeConfig)
	}
	if config.GRPC.ListenAddress != "" || config.GRPC.VersionService.Enabled || config.GRPC.BlockService.Enabled || config.GRPC.BlockResultsService.Enabled || config.GRPC.Privileged.ListenAddress != "" || config.GRPC.Privileged.PruningService.Enabled {
		return fmt.Errorf("%w: public and privileged gRPC surfaces must remain disabled", ErrUnsafeNodeConfig)
	}
	if config.PrivValidatorListenAddr != "" {
		return fmt.Errorf("%w: external signer socket must remain disabled", ErrUnsafeNodeConfig)
	}
	if config.P2P.ExternalAddress != "" || config.P2P.Seeds != "" || config.P2P.PersistentPeers != "" || config.P2P.UnconditionalPeerIDs != "" || config.P2P.PrivatePeerIDs != "" {
		return fmt.Errorf("%w: peer addresses must remain empty", ErrUnsafeNodeConfig)
	}
	if config.P2P.PexReactor || config.P2P.SeedMode || config.P2P.MaxNumInboundPeers != 0 || config.P2P.MaxNumOutboundPeers != 0 {
		return fmt.Errorf("%w: peer discovery and connectivity must remain disabled", ErrUnsafeNodeConfig)
	}
	if config.Mempool.Type != cmtconfig.MempoolTypeFlood ||
		config.Mempool.Recheck ||
		config.Mempool.RecheckTimeout != time.Second ||
		config.Mempool.Broadcast ||
		config.Mempool.WalPath != "" ||
		config.Mempool.Size != 1 ||
		config.Mempool.MaxTxsBytes != 1024 ||
		config.Mempool.CacheSize != 2 ||
		config.Mempool.MaxTxBytes != 1024 ||
		config.Mempool.KeepInvalidTxsInCache ||
		config.Mempool.ExperimentalMaxGossipConnectionsToPersistentPeers != 0 ||
		config.Mempool.ExperimentalMaxGossipConnectionsToNonPersistentPeers != 0 {
		return fmt.Errorf("%w: mempool must remain private canary-only flood (size=1, no broadcast)", ErrUnsafeNodeConfig)
	}
	if config.StateSync.Enable || config.BlockSync.Version != "v0" || !config.Consensus.CreateEmptyBlocks || config.Consensus.CreateEmptyBlocksInterval != 0 || config.TxIndex.Indexer != "null" || config.TxIndex.PsqlConn != "" {
		return fmt.Errorf("%w: state sync, block, or index policy mismatch", ErrUnsafeNodeConfig)
	}
	if config.Storage.DiscardABCIResponses || config.Storage.Compact || config.Storage.CompactionInterval != 1000 || config.Storage.ExperimentalKeyLayout != "v1" || config.Storage.Pruning.Interval != cmtconfig.DefaultPruningInterval || config.Storage.Pruning.DataCompanion.Enabled || config.Storage.Pruning.DataCompanion.InitialBlockRetainHeight != 0 || config.Storage.Pruning.DataCompanion.InitialBlockResultsRetainHeight != 0 {
		return fmt.Errorf("%w: storage and pruning policy mismatch", ErrUnsafeNodeConfig)
	}
	if config.Instrumentation.Prometheus {
		return fmt.Errorf("%w: metrics listener must remain disabled", ErrUnsafeNodeConfig)
	}
	if config.Instrumentation.PrometheusListenAddr != "" {
		if err := validateHostPortNumericLoopback(config.Instrumentation.PrometheusListenAddr); err != nil {
			return fmt.Errorf("%w: metrics address: %v", ErrUnsafeNodeConfig, err)
		}
		if config.Instrumentation.PrometheusListenAddr != "127.0.0.1:27660" {
			return fmt.Errorf("%w: metrics address differs from the frozen D1A endpoint", ErrUnsafeNodeConfig)
		}
	}
	if err := config.ValidateBasic(); err != nil {
		return fmt.Errorf("%w: upstream validation: %v", ErrUnsafeNodeConfig, err)
	}
	return nil
}

// runtimeFiles binds construction to pre-existing operator-provisioned files.
// This package never creates, resets, or implicitly falls back for any file.
type runtimeFiles struct {
	GenesisPath      string
	NodeKeyPath      string
	ValidatorKeyPath string
	SigningStatePath string
}

// signingLease is supplied only by the inherited operator boundary. Keeping it
// private prevents an importing package from manufacturing signing authority. A
// lease implementation must represent a live inherited capability, not an
// argv/environment token. WithSigningAuthority must hold authority atomically
// for the entire callback so revocation cannot linearize between validation and
// signature creation. The node is stopped when Done closes.
type signingLease interface {
	WithSigningAuthority(operation func() error) error
	Done() <-chan struct{}
}

type mutablePathPolicy struct {
	databaseDirectory string
	addressBookFile   string
	consensusWALFile  string
}

func physicalMutablePathPolicy(root string) mutablePathPolicy {
	return mutablePathPolicy{
		databaseDirectory: filepath.Join(root, "data"),
		addressBookFile:   filepath.Join(root, "config", "addrbook.json"),
		consensusWALFile:  filepath.Join(root, "data", "cs.wal", "wal"),
	}
}

// runInProcessNode consumes the sealed one-use binding obtained from the fixed
// inherited-channel entry point. It is deliberately private: importing code
// cannot choose paths, digests, signing leases, or CometBFT dependencies.
func runInProcessNode(
	ctx context.Context,
	binding *runtimeBinding,
	lease signingLease,
) error {
	return runInProcessNodeWithStoppedState(ctx, binding, lease, nil)
}

func runInProcessNodeWithStoppedState(
	ctx context.Context,
	binding *runtimeBinding,
	lease signingLease,
	stopped *stoppedNodeState,
) error {
	if ctx == nil {
		return fmt.Errorf("%w: context is nil", ErrUnsafeNodeConfig)
	}
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("%w: context ended before activation", ErrUnsafeNodeConfig)
	}
	if binding == nil {
		return fmt.Errorf("%w: runtime binding is required", ErrUnsafeNodeConfig)
	}
	if lease == nil {
		return fmt.Errorf("%w: live signing lease is required", ErrUnsafeNodeConfig)
	}
	leaseDone := lease.Done()
	if leaseDone == nil {
		return fmt.Errorf("%w: signing lease completion channel is required", ErrUnsafeNodeConfig)
	}
	if err := binding.claim(); err != nil {
		return err
	}
	defer binding.close()
	select {
	case <-leaseDone:
		return preStartSigningLeaseFailure(
			signingLeaseTerminationError(lease),
			nil,
			binding,
			stopped,
			"signing lease ended before activation",
		)
	default:
	}
	if err := withSigningAuthority(lease, func() error { return nil }); err != nil {
		return preStartSigningLeaseFailure(
			err,
			nil,
			binding,
			stopped,
			"initial signing lease check failed",
		)
	}
	if err := binding.verifyUnchanged(); err != nil {
		return err
	}
	config, err := newLoopbackConfig(binding.root)
	if err != nil {
		return err
	}
	canaryAuthority, err := loadCanaryAuthorityFromBinding(binding)
	if err != nil {
		return fmt.Errorf("construct AEN D1A application: %w", err)
	}
	application, err := app.NewApplication(app.Config{
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		GenesisAppState: binding.canonicalAppState,
		StateRoot:       binding.dataRoot,
		StateName:       applicationStateName,
		CanaryAuthority: canaryAuthority,
	})
	if err != nil {
		return fmt.Errorf("construct AEN D1A application: %w", err)
	}
	guardedValidator := &leaseGuardedPrivValidator{
		inner: binding.privValidator,
		lease: lease,
	}
	node, err := newInProcessNode(ctx, config, application, binding, guardedValidator)
	if err != nil {
		return err
	}
	if err := binding.verifyUnchanged(); err != nil {
		return err
	}
	select {
	case <-leaseDone:
		return preStartSigningLeaseFailure(
			signingLeaseTerminationError(lease),
			application,
			binding,
			stopped,
			"signing lease ended before node start",
		)
	default:
	}
	if err := withSigningAuthority(lease, func() error { return nil }); err != nil {
		return preStartSigningLeaseFailure(
			err,
			application,
			binding,
			stopped,
			"final signing lease check failed",
		)
	}
	if err := node.Start(); err != nil {
		return fmt.Errorf("start AEN D1A node: %w", err)
	}
	if err := binding.verifyImmutableRuntimeAnchors(); err != nil {
		if node.IsRunning() {
			_ = node.Stop()
		}
		node.Wait()
		return err
	}
	monitorContext, stopMonitor := context.WithCancel(ctx)
	defer stopMonitor()
	runtimeDrift := make(chan error, 1)
	go func() {
		ticker := time.NewTicker(runtimeAnchorPollInterval)
		defer ticker.Stop()
		for {
			select {
			case <-monitorContext.Done():
				return
			case <-ticker.C:
				if err := binding.verifyImmutableRuntimeAnchors(); err != nil {
					select {
					case runtimeDrift <- err:
					case <-monitorContext.Done():
					}
					return
				}
			}
		}
	}()

	var runError error
	select {
	case <-ctx.Done():
		runError = ctx.Err()
	case <-leaseDone:
		runError = signingLeaseTerminationError(lease)
	case runError = <-runtimeDrift:
	case <-node.Quit():
		node.Wait()
		return errors.New("AEN D1A node stopped unexpectedly")
	}
	var stopError error
	if node.IsRunning() {
		if err := node.Stop(); err != nil {
			stopError = fmt.Errorf("stop AEN D1A node: %w", err)
		}
	}
	node.Wait()
	if stopError != nil {
		return stopError
	}
	if runError == ErrOperatorRequestedStop && stopped != nil {
		observed, err := collectStoppedNodeState(application, binding)
		if err != nil {
			return err
		}
		*stopped = observed
	}
	return runError
}

func preStartSigningLeaseFailure(
	leaseError error,
	application *app.Application,
	binding *runtimeBinding,
	stopped *stoppedNodeState,
	detail string,
) error {
	if leaseError != ErrOperatorRequestedStop {
		return fmt.Errorf("%w: %s", ErrSigningLeaseEnded, detail)
	}
	if stopped != nil {
		observed, err := collectStoppedNodeState(application, binding)
		if err != nil {
			return err
		}
		*stopped = observed
	}
	return ErrOperatorRequestedStop
}

// loadCanaryAuthorityFromBinding loads the optional non-secret effect-scoped
// canary authority from config/canary-authority.public-v1.json.
// Missing → EMPTY_FAIL_CLOSED (nil, nil).
func loadCanaryAuthorityFromBinding(binding *runtimeBinding) (*app.CanaryAuthority, error) {
	if binding == nil || binding.configRoot == nil {
		return nil, nil
	}
	return app.LoadCanaryAuthority(binding.configRoot, app.CanaryAuthorityPublicFileName)
}

func collectStoppedNodeState(
	application *app.Application,
	binding *runtimeBinding,
) (stoppedNodeState, error) {
	if binding == nil || binding.privValidator == nil || binding.dataRoot == nil {
		return stoppedNodeState{}, fmt.Errorf("%w: stopped checkpoint dependencies are incomplete", ErrUnsafeNodeConfig)
	}
	if err := binding.verifyImmutableRuntimeAnchors(); err != nil {
		return stoppedNodeState{}, err
	}
	canaryAuthority, err := loadCanaryAuthorityFromBinding(binding)
	if err != nil {
		return stoppedNodeState{}, fmt.Errorf("reopen stopped durable application state: %w", err)
	}
	durableApplication, err := app.NewApplication(app.Config{
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		GenesisAppState: binding.canonicalAppState,
		StateRoot:       binding.dataRoot,
		StateName:       applicationStateName,
		CanaryAuthority: canaryAuthority,
	})
	if err != nil {
		return stoppedNodeState{}, fmt.Errorf("reopen stopped durable application state: %w", err)
	}
	durable := durableApplication.State()
	if application != nil {
		retained := application.State()
		if retained.Height != durable.Height || !bytes.Equal(retained.AppHash, durable.AppHash) || !bytes.Equal(retained.BlockHash, durable.BlockHash) {
			return stoppedNodeState{}, fmt.Errorf("%w: stopped application state differs from durable readback", ErrUnsafeNodeConfig)
		}
	}
	hrs, err := binding.privValidator.stoppedSigningHRS()
	if err != nil {
		return stoppedNodeState{}, fmt.Errorf("%w: stopped signing HRS cannot be rebound: %v", ErrUnsafeNodeConfig, err)
	}
	observed, err := stoppedNodeStateFromDurableValues(
		durable.Height,
		durable.BlockHash,
		durable.AppHash,
		hrs.Height,
		hrs.Round,
		hrs.Step,
	)
	if err != nil {
		return stoppedNodeState{}, err
	}
	return observed, nil
}

type operatorRequestedStopLease interface {
	operatorRequestedStopObserved() bool
}

func signingLeaseTerminationError(lease signingLease) error {
	classified, ok := lease.(operatorRequestedStopLease)
	if ok && classified.operatorRequestedStopObserved() {
		return ErrOperatorRequestedStop
	}
	return ErrSigningLeaseEnded
}

// newInProcessNode assembles but does not start a CometBFT node. Keeping this
// constructor unexported prevents callers from bypassing runInProcessNode's
// lease and runtime-file gates.
func newInProcessNode(
	ctx context.Context,
	config *cmtconfig.Config,
	application *app.Application,
	binding *runtimeBinding,
	privValidator cmtTypes.PrivValidator,
) (*cmtNode.Node, error) {
	if ctx == nil || ctx.Err() != nil {
		return nil, fmt.Errorf("%w: live node context is required", ErrUnsafeNodeConfig)
	}
	if application == nil || binding == nil || privValidator == nil || binding.nodeKey == nil {
		return nil, fmt.Errorf("%w: bound in-process node dependencies are required", ErrUnsafeNodeConfig)
	}
	if err := validateLoopbackConfig(config); err != nil {
		return nil, err
	}
	return cmtNode.NewNode(
		ctx,
		config,
		privValidator,
		binding.nodeKey,
		proxy.NewLocalClientCreator(application),
		binding.genesisProvider(),
		cmtconfig.DefaultDBProvider,
		cmtNode.DefaultMetricsProvider(config.Instrumentation),
		cmtlog.NewNopLogger(),
	)
}

type leaseGuardedPrivValidator struct {
	mu    sync.Mutex
	inner cmtTypes.PrivValidator
	lease signingLease
}

func (validator *leaseGuardedPrivValidator) GetPubKey() (crypto.PubKey, error) {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	var publicKey crypto.PubKey
	err := withSigningAuthority(validator.lease, func() error {
		var operationError error
		publicKey, operationError = validator.inner.GetPubKey()
		return operationError
	})
	return publicKey, err
}

func (validator *leaseGuardedPrivValidator) SignVote(chainID string, vote *cmtproto.Vote, signExtension bool) error {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	return withSigningAuthority(validator.lease, func() error {
		return validator.inner.SignVote(chainID, vote, signExtension)
	})
}

func (validator *leaseGuardedPrivValidator) SignProposal(chainID string, proposal *cmtproto.Proposal) error {
	validator.mu.Lock()
	defer validator.mu.Unlock()
	return withSigningAuthority(validator.lease, func() error {
		return validator.inner.SignProposal(chainID, proposal)
	})
}

func (*leaseGuardedPrivValidator) SignBytes([]byte) ([]byte, error) {
	return nil, ErrArbitrarySigningDisabled
}

func withSigningAuthority(lease signingLease, operation func() error) error {
	if lease == nil || operation == nil {
		return ErrSigningLeaseEnded
	}
	var callbackMu sync.Mutex
	var leaseReturned atomic.Bool
	callbackActive := true
	callbackCalls := 0
	protocolViolation := false
	var operationError error
	guardError := lease.WithSigningAuthority(func() error {
		callbackMu.Lock()
		defer callbackMu.Unlock()
		if !callbackActive || callbackCalls != 0 {
			protocolViolation = true
			return ErrSigningLeaseEnded
		}
		callbackCalls++
		operationError = operation()
		if leaseReturned.Load() {
			protocolViolation = true
		}
		return operationError
	})
	leaseReturned.Store(true)
	callbackMu.Lock()
	callbackActive = false
	calls := callbackCalls
	violation := protocolViolation
	callbackMu.Unlock()
	if calls == 0 && !violation && guardError == ErrOperatorRequestedStop {
		return ErrOperatorRequestedStop
	}
	if calls != 1 || violation {
		return fmt.Errorf("%w: signing callback must run synchronously exactly once", ErrSigningLeaseEnded)
	}
	if operationError != nil {
		return operationError
	}
	if guardError != nil {
		return fmt.Errorf("%w: signing authority ended during operation", ErrSigningLeaseEnded)
	}
	return nil
}

func validateTCPNumericLoopback(address string) error {
	parsed, err := url.Parse(address)
	if err != nil {
		return err
	}
	if parsed.Scheme != "tcp" || parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" {
		return errors.New("address must be a plain tcp URL")
	}
	return validateHostPortNumericLoopback(parsed.Host)
}

func validateHostPortNumericLoopback(address string) error {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	if host != "127.0.0.1" {
		return errors.New("host must be numeric IPv4 loopback 127.0.0.1")
	}
	portNumber, err := strconv.ParseUint(port, 10, 16)
	if err != nil || portNumber == 0 {
		return errors.New("port must be a non-zero decimal number")
	}
	return nil
}
