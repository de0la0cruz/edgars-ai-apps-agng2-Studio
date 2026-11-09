package aennode

import (
	"bytes"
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

	cmtproto "github.com/cometbft/cometbft/api/cometbft/types/v1"
	cmtconfig "github.com/cometbft/cometbft/config"
	cmtcrypto "github.com/cometbft/cometbft/crypto"
	"github.com/cometbft/cometbft/crypto/ed25519"
	cmtjson "github.com/cometbft/cometbft/libs/json"
	"github.com/cometbft/cometbft/libs/protoio"
	cmtNode "github.com/cometbft/cometbft/node"
	"github.com/cometbft/cometbft/p2p"
	"github.com/cometbft/cometbft/privval"
	cmtTypes "github.com/cometbft/cometbft/types"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/internal/securefile"
)

const (
	maxGenesisBytes      = 1 << 20
	maxPrivateKeyBytes   = 16 << 10
	maxSigningStateBytes = 16 << 10
	applicationStateName = "aen-d1a-app-state.json"
)

// runtimeFileDigests are ephemeral point-of-use expectations supplied by the
// operator's already-verified activation capsule. Values identify bytes but
// must not be persisted as hashes of private key material in public evidence.
type runtimeFileDigests struct {
	GenesisSHA256      string
	NodeKeySHA256      string
	ValidatorKeySHA256 string
	SigningStateSHA256 string
}

type runtimeFileSnapshot struct {
	label    string
	root     *os.Root
	name     string
	maxBytes int64
	digest   string
	body     []byte
	identity runtimeFileIdentity
}

type runtimeFileIdentity struct {
	device  uint64
	inode   uint64
	uid     uint32
	nlink   uint64
	mode    os.FileMode
	size    int64
	modNano int64
}

// runtimeBinding is a sealed, single-use projection of exact runtime bytes.
// Its fields are intentionally private so runInProcessNode cannot be wired to
// caller-selected CometBFT dependencies after validation.
type runtimeBinding struct {
	mu                sync.Mutex
	closeOnce         sync.Once
	claimed           bool
	root              string
	rootIdentity      runtimeFileIdentity
	configIdentity    runtimeFileIdentity
	dataIdentity      runtimeFileIdentity
	rootHandle        *os.Root
	configRoot        *os.Root
	dataRoot          *os.Root
	files             runtimeFiles
	snapshots         []runtimeFileSnapshot
	genesisDoc        *cmtTypes.GenesisDoc
	canonicalAppState []byte
	nodeKey           *p2p.NodeKey
	privValidator     *durablePrivValidator
}

// bindRuntimeFiles opens all four pre-existing authority files without
// following links, verifies exact in-memory digests, parses their identities,
// and returns a one-use binding. It creates no directory, file, or key.
func bindRuntimeFiles(root string, files runtimeFiles, expected runtimeFileDigests) (*runtimeBinding, error) {
	config, err := newLoopbackConfig(root)
	if err != nil {
		return nil, err
	}
	rootIdentity, err := validateRuntimeRoot(config.RootDir)
	if err != nil {
		return nil, err
	}
	if err := validateRuntimeFilePaths(config, files); err != nil {
		return nil, err
	}
	rootHandle, err := os.OpenRoot(config.RootDir)
	if err != nil {
		return nil, fmt.Errorf("%w: retain runtime root descriptor", ErrUnsafeNodeConfig)
	}
	var configRoot, dataRoot *os.Root
	success := false
	defer func() {
		if success {
			return
		}
		if dataRoot != nil {
			_ = dataRoot.Close()
		}
		if configRoot != nil {
			_ = configRoot.Close()
		}
		_ = rootHandle.Close()
	}()
	descriptorIdentity, err := runtimeRootDescriptorIdentity(rootHandle)
	if err != nil || descriptorIdentity != rootIdentity {
		return nil, fmt.Errorf("%w: runtime root changed while its descriptor was retained", ErrUnsafeNodeConfig)
	}
	configRoot, err = rootHandle.OpenRoot("config")
	if err != nil || securefile.ValidateDirectory(configRoot) != nil {
		return nil, fmt.Errorf("%w: config directory cannot be retained privately", ErrUnsafeNodeConfig)
	}
	configIdentity, err := runtimeRootDescriptorIdentity(configRoot)
	if err != nil {
		return nil, fmt.Errorf("%w: config directory identity is unavailable", ErrUnsafeNodeConfig)
	}
	dataRoot, err = rootHandle.OpenRoot("data")
	if err != nil || securefile.ValidateDirectory(dataRoot) != nil {
		return nil, fmt.Errorf("%w: data directory cannot be retained privately", ErrUnsafeNodeConfig)
	}
	dataIdentity, err := runtimeRootDescriptorIdentity(dataRoot)
	if err != nil {
		return nil, fmt.Errorf("%w: data directory identity is unavailable", ErrUnsafeNodeConfig)
	}
	specifications := []struct {
		label    string
		root     *os.Root
		name     string
		maxBytes int64
		digest   string
	}{
		{label: "genesis", root: configRoot, name: filepath.Base(files.GenesisPath), maxBytes: maxGenesisBytes, digest: expected.GenesisSHA256},
		{label: "node key", root: configRoot, name: filepath.Base(files.NodeKeyPath), maxBytes: maxPrivateKeyBytes, digest: expected.NodeKeySHA256},
		{label: "validator key", root: configRoot, name: filepath.Base(files.ValidatorKeyPath), maxBytes: maxPrivateKeyBytes, digest: expected.ValidatorKeySHA256},
		{label: "validator signing state", root: dataRoot, name: filepath.Base(files.SigningStatePath), maxBytes: maxSigningStateBytes, digest: expected.SigningStateSHA256},
	}
	snapshots := make([]runtimeFileSnapshot, 0, len(specifications))
	for _, specification := range specifications {
		snapshot, err := readBoundRuntimeFile(specification.root, specification.label, specification.name, specification.maxBytes, specification.digest)
		if err != nil {
			return nil, err
		}
		snapshots = append(snapshots, snapshot)
	}

	genesis, canonicalAppState, err := parseBoundGenesis(snapshots[0].body)
	if err != nil {
		return nil, err
	}
	nodeKey, err := parseBoundNodeKey(snapshots[1].body)
	if err != nil {
		return nil, err
	}
	validatorKey, err := parseBoundValidatorKey(snapshots[2].body)
	if err != nil {
		return nil, err
	}
	signingState, err := parseBoundSigningState(snapshots[3].body)
	if err != nil {
		return nil, err
	}

	validatorPublicKey := validatorKey.PrivKey.PubKey()
	if !samePublicKey(validatorKey.PubKey, validatorPublicKey) || !bytes.Equal(validatorKey.Address, validatorPublicKey.Address()) {
		return nil, fmt.Errorf("%w: validator key file identity is internally inconsistent", ErrUnsafeNodeConfig)
	}
	if !samePublicKey(genesis.Validators[0].PubKey, validatorPublicKey) {
		return nil, fmt.Errorf("%w: validator key does not match the bound genesis validator", ErrUnsafeNodeConfig)
	}
	if samePublicKey(nodeKey.PubKey(), validatorPublicKey) {
		return nil, fmt.Errorf("%w: node and validator keys must remain distinct", ErrUnsafeNodeConfig)
	}
	if err := validateSigningStateProof(signingState, validatorKey.PubKey); err != nil {
		return nil, err
	}

	fileValidator, err := newDurablePrivValidator(validatorKey, signingState, dataRoot, filepath.Base(files.SigningStatePath))
	if err != nil {
		return nil, err
	}
	binding := &runtimeBinding{
		root:              config.RootDir,
		rootIdentity:      rootIdentity,
		configIdentity:    configIdentity,
		dataIdentity:      dataIdentity,
		rootHandle:        rootHandle,
		configRoot:        configRoot,
		dataRoot:          dataRoot,
		files:             files,
		snapshots:         snapshots,
		genesisDoc:        cloneGenesisDoc(genesis),
		canonicalAppState: bytes.Clone(canonicalAppState),
		nodeKey:           nodeKey,
		privValidator:     fileValidator,
	}
	success = true
	return binding, nil
}

func (binding *runtimeBinding) claim() error {
	binding.mu.Lock()
	defer binding.mu.Unlock()
	if binding.claimed {
		return fmt.Errorf("%w: runtime binding is single-use", ErrUnsafeNodeConfig)
	}
	binding.claimed = true
	return nil
}

func (binding *runtimeBinding) verifyUnchanged() error {
	return binding.verifySnapshotPrefix(len(binding.snapshots))
}

// verifyImmutableRuntimeAnchors excludes the validator signing-state body,
// which the durable signer legitimately replaces atomically after consensus
// signatures. The retained data directory remains checked, while genesis and
// both long-lived key identities must stay byte-for-byte unchanged.
func (binding *runtimeBinding) verifyImmutableRuntimeAnchors() error {
	return binding.verifySnapshotPrefix(3)
}

func (binding *runtimeBinding) verifySnapshotPrefix(count int) error {
	if binding == nil || count < 0 || count > len(binding.snapshots) {
		return fmt.Errorf("%w: runtime binding verification range is invalid", ErrUnsafeNodeConfig)
	}
	currentRoot, err := validateRuntimeRoot(binding.root)
	if err != nil || currentRoot != binding.rootIdentity {
		return fmt.Errorf("%w: runtime root changed after binding", ErrUnsafeNodeConfig)
	}
	descriptorIdentity, err := runtimeRootDescriptorIdentity(binding.rootHandle)
	if err != nil || descriptorIdentity != binding.rootIdentity {
		return fmt.Errorf("%w: retained runtime root identity changed after binding", ErrUnsafeNodeConfig)
	}
	if err := verifyRetainedSubdirectory(binding.rootHandle, "config", binding.configIdentity); err != nil {
		return err
	}
	if err := verifyRetainedSubdirectory(binding.rootHandle, "data", binding.dataIdentity); err != nil {
		return err
	}
	for _, expected := range binding.snapshots[:count] {
		actual, err := readBoundRuntimeFile(expected.root, expected.label, expected.name, expected.maxBytes, expected.digest)
		if err != nil {
			return err
		}
		if actual.identity != expected.identity || !bytes.Equal(actual.body, expected.body) {
			return fmt.Errorf("%w: %s changed after binding", ErrUnsafeNodeConfig, expected.label)
		}
	}
	return nil
}

func (binding *runtimeBinding) close() {
	binding.closeOnce.Do(func() {
		if binding.dataRoot != nil {
			_ = binding.dataRoot.Close()
		}
		if binding.configRoot != nil {
			_ = binding.configRoot.Close()
		}
		if binding.rootHandle != nil {
			_ = binding.rootHandle.Close()
		}
	})
}

func (binding *runtimeBinding) genesisProvider() cmtNode.GenesisDocProvider {
	genesis := cloneGenesisDoc(binding.genesisDoc)
	checksum := sha256.Sum256(binding.snapshots[0].body)
	return func() (cmtNode.ChecksummedGenesisDoc, error) {
		return cmtNode.ChecksummedGenesisDoc{
			GenesisDoc:     cloneGenesisDoc(genesis),
			Sha256Checksum: bytes.Clone(checksum[:]),
		}, nil
	}
}

func samePublicKey(left, right cmtcrypto.PubKey) bool {
	return left != nil && right != nil && left.Type() == right.Type() && bytes.Equal(left.Bytes(), right.Bytes())
}

func cloneGenesisDoc(genesis *cmtTypes.GenesisDoc) *cmtTypes.GenesisDoc {
	if genesis == nil {
		return nil
	}
	clone := &cmtTypes.GenesisDoc{
		GenesisTime:   genesis.GenesisTime,
		ChainID:       genesis.ChainID,
		InitialHeight: genesis.InitialHeight,
		AppHash:       bytes.Clone(genesis.AppHash),
		AppState:      bytes.Clone(genesis.AppState),
	}
	if genesis.ConsensusParams != nil {
		params := *genesis.ConsensusParams
		params.Validator.PubKeyTypes = append([]string(nil), genesis.ConsensusParams.Validator.PubKeyTypes...)
		clone.ConsensusParams = &params
	}
	clone.Validators = make([]cmtTypes.GenesisValidator, len(genesis.Validators))
	for index, validator := range genesis.Validators {
		clone.Validators[index] = cmtTypes.GenesisValidator{
			Address: bytes.Clone(validator.Address),
			PubKey:  ed25519.PubKey(bytes.Clone(validator.PubKey.Bytes())),
			Power:   validator.Power,
			Name:    validator.Name,
		}
	}
	return clone
}

func validateRuntimeRoot(root string) (runtimeFileIdentity, error) {
	if root == "" || !filepath.IsAbs(root) || filepath.Clean(root) != root {
		return runtimeFileIdentity{}, fmt.Errorf("%w: runtime root must be an absolute canonical path", ErrUnsafeNodeConfig)
	}
	resolved, err := filepath.EvalSymlinks(root)
	if err != nil || resolved != root {
		return runtimeFileIdentity{}, fmt.Errorf("%w: runtime root must contain no symbolic-link resolution", ErrUnsafeNodeConfig)
	}
	info, err := os.Lstat(root)
	if err != nil {
		return runtimeFileIdentity{}, fmt.Errorf("%w: runtime root is absent or unreadable", ErrUnsafeNodeConfig)
	}
	if err := validatePrivateDirectoryInfo(info); err != nil {
		return runtimeFileIdentity{}, fmt.Errorf("%w: runtime root: %v", ErrUnsafeNodeConfig, err)
	}
	return identityFromInfo(info)
}

func validateRuntimeFilePaths(config *cmtconfig.Config, files runtimeFiles) error {
	if config == nil {
		return fmt.Errorf("%w: config is nil", ErrUnsafeNodeConfig)
	}
	expected := []struct {
		label      string
		configured string
		provided   string
	}{
		{label: "genesis", configured: config.GenesisFile(), provided: files.GenesisPath},
		{label: "node key", configured: config.NodeKeyFile(), provided: files.NodeKeyPath},
		{label: "validator key", configured: config.PrivValidatorKeyFile(), provided: files.ValidatorKeyPath},
		{label: "validator signing state", configured: config.PrivValidatorStateFile(), provided: files.SigningStatePath},
	}
	seen := make(map[string]struct{}, len(expected))
	for _, file := range expected {
		if file.provided == "" || !filepath.IsAbs(file.provided) {
			return fmt.Errorf("%w: %s path must be absolute", ErrUnsafeNodeConfig, file.label)
		}
		cleaned := filepath.Clean(file.provided)
		if file.provided != cleaned {
			return fmt.Errorf("%w: %s path must already be canonical", ErrUnsafeNodeConfig, file.label)
		}
		if filepath.Clean(file.configured) != cleaned {
			return fmt.Errorf("%w: %s path does not match the frozen config", ErrUnsafeNodeConfig, file.label)
		}
		if !pathWithin(config.RootDir, cleaned) {
			return fmt.Errorf("%w: %s path escapes the runtime root", ErrUnsafeNodeConfig, file.label)
		}
		if _, duplicate := seen[cleaned]; duplicate {
			return fmt.Errorf("%w: runtime file paths must be distinct", ErrUnsafeNodeConfig)
		}
		seen[cleaned] = struct{}{}
	}
	return nil
}

func readBoundRuntimeFile(root *os.Root, label string, name string, maxBytes int64, expectedDigest string) (runtimeFileSnapshot, error) {
	if err := validateLowerSHA256(expectedDigest); err != nil {
		return runtimeFileSnapshot{}, fmt.Errorf("%w: %s expected digest is invalid", ErrUnsafeNodeConfig, label)
	}
	body, info, err := securefile.ReadPrivate(root, name, maxBytes)
	if err != nil {
		return runtimeFileSnapshot{}, fmt.Errorf("%w: %s descriptor-relative read failed: %v", ErrUnsafeNodeConfig, label, err)
	}
	identity, err := identityFromInfo(info)
	if err != nil {
		return runtimeFileSnapshot{}, fmt.Errorf("%w: %s identity is unavailable", ErrUnsafeNodeConfig, label)
	}
	digest := sha256.Sum256(body)
	actualDigest := hex.EncodeToString(digest[:])
	if actualDigest != expectedDigest {
		return runtimeFileSnapshot{}, fmt.Errorf("%w: %s digest mismatch", ErrUnsafeNodeConfig, label)
	}
	return runtimeFileSnapshot{
		label: label, root: root, name: name, maxBytes: maxBytes, digest: actualDigest,
		body: bytes.Clone(body), identity: identity,
	}, nil
}

func runtimeRootDescriptorIdentity(root *os.Root) (runtimeFileIdentity, error) {
	if err := securefile.ValidateDirectory(root); err != nil {
		return runtimeFileIdentity{}, err
	}
	directory, err := root.Open(".")
	if err != nil {
		return runtimeFileIdentity{}, err
	}
	defer directory.Close()
	info, err := directory.Stat()
	if err != nil {
		return runtimeFileIdentity{}, err
	}
	return identityFromInfo(info)
}

func verifyRetainedSubdirectory(parent *os.Root, name string, expected runtimeFileIdentity) error {
	current, err := parent.OpenRoot(name)
	if err != nil {
		return fmt.Errorf("%w: runtime %s directory entry changed after binding", ErrUnsafeNodeConfig, name)
	}
	defer current.Close()
	identity, err := runtimeRootDescriptorIdentity(current)
	if err != nil || !sameMutableDirectoryIdentity(identity, expected) {
		return fmt.Errorf("%w: runtime %s directory entry changed after binding", ErrUnsafeNodeConfig, name)
	}
	return nil
}

func sameMutableDirectoryIdentity(left, right runtimeFileIdentity) bool {
	return left.device == right.device && left.inode == right.inode && left.uid == right.uid && left.mode == right.mode
}

func validatePrivateDirectoryInfo(info os.FileInfo) error {
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("must be a real directory")
	}
	if info.Mode().Perm()&0o077 != 0 {
		return errors.New("permissions must exclude group and other")
	}
	identity, err := identityFromInfo(info)
	if err != nil || identity.uid != uint32(os.Geteuid()) {
		return errors.New("must be owned by the effective user")
	}
	return nil
}

func validatePrivateFileInfo(info os.FileInfo) error {
	return securefile.ValidatePrivateFileInfo(info)
}

func identityFromInfo(info os.FileInfo) (runtimeFileIdentity, error) {
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return runtimeFileIdentity{}, errors.New("unsupported file identity")
	}
	return runtimeFileIdentity{
		device: uint64(stat.Dev), inode: uint64(stat.Ino), uid: stat.Uid,
		nlink: uint64(stat.Nlink), mode: info.Mode(), size: info.Size(), modNano: info.ModTime().UnixNano(),
	}, nil
}

func parseBoundGenesis(body []byte) (*cmtTypes.GenesisDoc, []byte, error) {
	if err := requireExactJSONObjectKeys(body,
		[]string{"app_hash", "app_state", "chain_id", "consensus_params", "genesis_time", "initial_height", "validators"},
		[]string{"app_hash", "app_state", "chain_id", "consensus_params", "genesis_time", "initial_height", "validators"},
		"genesis"); err != nil {
		return nil, nil, err
	}
	if err := requireExactNestedJSONObjectKeys(body, []string{"consensus_params"}, []string{"block", "evidence", "feature", "synchrony", "validator", "version"}, "genesis consensus parameters"); err != nil {
		return nil, nil, err
	}
	for _, inventory := range []struct {
		path  []string
		keys  []string
		label string
	}{
		{path: []string{"consensus_params", "block"}, keys: []string{"max_bytes", "max_gas"}, label: "genesis block parameters"},
		{path: []string{"consensus_params", "evidence"}, keys: []string{"max_age_duration", "max_age_num_blocks", "max_bytes"}, label: "genesis evidence parameters"},
		{path: []string{"consensus_params", "validator"}, keys: []string{"pub_key_types"}, label: "genesis validator parameters"},
		{path: []string{"consensus_params", "version"}, keys: []string{"app"}, label: "genesis version parameters"},
		{path: []string{"consensus_params", "synchrony"}, keys: []string{"message_delay", "precision"}, label: "genesis synchrony parameters"},
		{path: []string{"consensus_params", "feature"}, keys: []string{"pbts_enable_height", "vote_extensions_enable_height"}, label: "genesis feature parameters"},
	} {
		if err := requireExactNestedJSONObjectKeys(body, inventory.path, inventory.keys, inventory.label); err != nil {
			return nil, nil, err
		}
	}
	var rawGenesis cmtTypes.GenesisDoc
	if err := cmtjson.Unmarshal(body, &rawGenesis); err != nil {
		return nil, nil, fmt.Errorf("%w: decode raw bound genesis identity", ErrUnsafeNodeConfig)
	}
	if rawGenesis.GenesisTime.IsZero() {
		return nil, nil, fmt.Errorf("%w: bound genesis time must be explicit and nonzero", ErrUnsafeNodeConfig)
	}
	if rawGenesis.InitialHeight != app.CanonicalInitialHeight {
		return nil, nil, fmt.Errorf("%w: bound genesis initial height must be explicit and canonical", ErrUnsafeNodeConfig)
	}
	if rawGenesis.ConsensusParams == nil {
		return nil, nil, fmt.Errorf("%w: bound genesis consensus parameters must be explicit", ErrUnsafeNodeConfig)
	}
	if len(rawGenesis.Validators) != 1 || rawGenesis.Validators[0].PubKey == nil || len(rawGenesis.Validators[0].Address) == 0 {
		return nil, nil, fmt.Errorf("%w: bound genesis validator identity must be explicit", ErrUnsafeNodeConfig)
	}
	if !bytes.Equal(rawGenesis.Validators[0].Address, rawGenesis.Validators[0].PubKey.Address()) {
		return nil, nil, fmt.Errorf("%w: bound genesis validator address must match its public key", ErrUnsafeNodeConfig)
	}
	genesis, err := cmtTypes.GenesisDocFromJSON(body)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: decode bound genesis", ErrUnsafeNodeConfig)
	}
	if genesis.ChainID != app.CanonicalChainID || genesis.InitialHeight != app.CanonicalInitialHeight || genesis.GenesisTime.IsZero() || len(genesis.AppHash) != 0 {
		return nil, nil, fmt.Errorf("%w: noncanonical bound genesis identity", ErrUnsafeNodeConfig)
	}
	if genesis.ConsensusParams == nil {
		return nil, nil, fmt.Errorf("%w: bound genesis consensus parameters must be explicit", ErrUnsafeNodeConfig)
	}
	// The exact file digest binds the complete v1 consensus inventory. These
	// critical checks keep extensions disabled and validator keys Ed25519-only.
	if genesis.ConsensusParams.Feature.VoteExtensionsEnableHeight != 0 {
		return nil, nil, fmt.Errorf("%w: vote extensions must remain disabled in D1A genesis", ErrUnsafeNodeConfig)
	}
	if len(genesis.ConsensusParams.Validator.PubKeyTypes) != 1 || genesis.ConsensusParams.Validator.PubKeyTypes[0] != ed25519.KeyType {
		return nil, nil, fmt.Errorf("%w: genesis validator pubkey types must be exactly ed25519", ErrUnsafeNodeConfig)
	}
	if len(genesis.Validators) != 1 || genesis.Validators[0].Power != 1 || genesis.Validators[0].Name != "agng-aen-d1a-single-validator" || genesis.Validators[0].PubKey == nil || genesis.Validators[0].PubKey.Type() != ed25519.KeyType {
		return nil, nil, fmt.Errorf("%w: bound genesis requires one power-one Ed25519 validator", ErrUnsafeNodeConfig)
	}
	if err := requireExactJSONArrayObjectKeys(body, "validators", []string{"address", "name", "power", "pub_key"}); err != nil {
		return nil, nil, err
	}
	if err := requireExactJSONArrayNestedObjectKeys(body, "validators", 0, []string{"pub_key"}, []string{"type", "value"}, "genesis validator public key"); err != nil {
		return nil, nil, err
	}
	state, canonicalAppState, err := app.ParseGenesisAppState(genesis.AppState)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: bound genesis application state is invalid", ErrUnsafeNodeConfig)
	}
	fingerprint, err := app.ConsensusPublicKeyFingerprint(genesis.Validators[0].PubKey.Bytes())
	if err != nil || fingerprint != state.SelfBondIdentityCommitment.ConsensusPublicKeyFingerprintSHA256 {
		return nil, nil, fmt.Errorf("%w: bound genesis validator commitment mismatch", ErrUnsafeNodeConfig)
	}
	return genesis, canonicalAppState, nil
}

func parseBoundNodeKey(body []byte) (*p2p.NodeKey, error) {
	if err := requireExactJSONObjectKeys(body, []string{"priv_key"}, []string{"priv_key"}, "node key"); err != nil {
		return nil, err
	}
	if err := requireExactNestedJSONObjectKeys(body, []string{"priv_key"}, []string{"type", "value"}, "node private key"); err != nil {
		return nil, err
	}
	var nodeKey p2p.NodeKey
	if err := cmtjson.Unmarshal(body, &nodeKey); err != nil || nodeKey.PrivKey == nil || nodeKey.PrivKey.Type() != ed25519.KeyType {
		return nil, fmt.Errorf("%w: node key must contain one Ed25519 private key", ErrUnsafeNodeConfig)
	}
	return &nodeKey, nil
}

func parseBoundValidatorKey(body []byte) (privval.FilePVKey, error) {
	if err := requireExactJSONObjectKeys(body, []string{"address", "priv_key", "pub_key"}, []string{"address", "priv_key", "pub_key"}, "validator key"); err != nil {
		return privval.FilePVKey{}, err
	}
	if err := requireExactNestedJSONObjectKeys(body, []string{"pub_key"}, []string{"type", "value"}, "validator public key"); err != nil {
		return privval.FilePVKey{}, err
	}
	if err := requireExactNestedJSONObjectKeys(body, []string{"priv_key"}, []string{"type", "value"}, "validator private key"); err != nil {
		return privval.FilePVKey{}, err
	}
	var validatorKey privval.FilePVKey
	if err := cmtjson.Unmarshal(body, &validatorKey); err != nil || validatorKey.PrivKey == nil || validatorKey.PubKey == nil || validatorKey.PrivKey.Type() != ed25519.KeyType || validatorKey.PubKey.Type() != ed25519.KeyType {
		return privval.FilePVKey{}, fmt.Errorf("%w: validator key must contain one Ed25519 keypair", ErrUnsafeNodeConfig)
	}
	return validatorKey, nil
}

func parseBoundSigningState(body []byte) (privval.FilePVLastSignState, error) {
	if err := requireExactJSONObjectKeys(body,
		[]string{"height", "round", "signature", "signbytes", "step"},
		[]string{"height", "round", "step"},
		"validator signing state"); err != nil {
		return privval.FilePVLastSignState{}, err
	}
	var state privval.FilePVLastSignState
	if err := cmtjson.Unmarshal(body, &state); err != nil {
		return state, fmt.Errorf("%w: validator signing state is invalid", ErrUnsafeNodeConfig)
	}
	if state.Height < 0 || state.Round < 0 || state.Step < 0 || state.Step > 3 {
		return state, fmt.Errorf("%w: validator signing HRS is invalid", ErrUnsafeNodeConfig)
	}
	if (len(state.Signature) == 0) != (len(state.SignBytes) == 0) {
		return state, fmt.Errorf("%w: validator signing signature and sign bytes must be paired", ErrUnsafeNodeConfig)
	}
	if len(state.Signature) != 0 && len(state.Signature) != ed25519.SignatureSize {
		return state, fmt.Errorf("%w: validator signing signature length is invalid", ErrUnsafeNodeConfig)
	}
	if state.Height == 0 && (state.Round != 0 || state.Step != 0 || len(state.Signature) != 0) {
		return state, fmt.Errorf("%w: height-zero validator signing state must be empty", ErrUnsafeNodeConfig)
	}
	if state.Height > 0 && state.Step == 0 {
		return state, fmt.Errorf("%w: committed validator signing state cannot use the initial step", ErrUnsafeNodeConfig)
	}
	return state, nil
}

func validateSigningStateProof(state privval.FilePVLastSignState, publicKey cmtcrypto.PubKey) error {
	if state.Height == 0 {
		return nil
	}
	if publicKey == nil || !publicKey.VerifySignature(state.SignBytes, state.Signature) {
		return fmt.Errorf("%w: validator signing state signature is invalid", ErrUnsafeNodeConfig)
	}
	var height int64
	var round int64
	switch state.Step {
	case 1:
		var proposal cmtproto.CanonicalProposal
		if err := protoio.UnmarshalDelimited(state.SignBytes, &proposal); err != nil {
			return fmt.Errorf("%w: validator proposal sign bytes are invalid", ErrUnsafeNodeConfig)
		}
		canonical, err := protoio.MarshalDelimited(&proposal)
		if err != nil || !bytes.Equal(canonical, state.SignBytes) || proposal.Type != cmtproto.ProposalType || proposal.ChainID != app.CanonicalChainID {
			return fmt.Errorf("%w: validator proposal sign bytes are noncanonical", ErrUnsafeNodeConfig)
		}
		height, round = proposal.Height, proposal.Round
	case 2, 3:
		var vote cmtproto.CanonicalVote
		if err := protoio.UnmarshalDelimited(state.SignBytes, &vote); err != nil {
			return fmt.Errorf("%w: validator vote sign bytes are invalid", ErrUnsafeNodeConfig)
		}
		canonical, err := protoio.MarshalDelimited(&vote)
		expectedType := cmtproto.PrevoteType
		if state.Step == 3 {
			expectedType = cmtproto.PrecommitType
		}
		if err != nil || !bytes.Equal(canonical, state.SignBytes) || vote.Type != expectedType || vote.ChainID != app.CanonicalChainID {
			return fmt.Errorf("%w: validator vote sign bytes are noncanonical", ErrUnsafeNodeConfig)
		}
		height, round = vote.Height, vote.Round
	default:
		return fmt.Errorf("%w: validator signing step is unsupported", ErrUnsafeNodeConfig)
	}
	if height != state.Height || round != int64(state.Round) {
		return fmt.Errorf("%w: validator signing state HRS does not match its signed bytes", ErrUnsafeNodeConfig)
	}
	return nil
}

func mustNestedObject(body []byte, field string) []byte {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(body, &object); err != nil {
		return []byte("{}")
	}
	return object[field]
}

func requireExactJSONObjectKeys(body []byte, allowed []string, required []string, label string) error {
	if err := rejectDuplicateJSONKeys(body); err != nil {
		return fmt.Errorf("%w: %s contains duplicate or malformed JSON", ErrUnsafeNodeConfig, label)
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	var object map[string]json.RawMessage
	if err := decoder.Decode(&object); err != nil {
		return fmt.Errorf("%w: %s must be one JSON object", ErrUnsafeNodeConfig, label)
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return fmt.Errorf("%w: %s contains trailing JSON", ErrUnsafeNodeConfig, label)
	}
	allowedSet := make(map[string]struct{}, len(allowed))
	for _, key := range allowed {
		allowedSet[key] = struct{}{}
	}
	for key := range object {
		if _, ok := allowedSet[key]; !ok {
			return fmt.Errorf("%w: %s contains an unknown field", ErrUnsafeNodeConfig, label)
		}
	}
	for _, key := range required {
		if _, ok := object[key]; !ok {
			return fmt.Errorf("%w: %s omits a required field", ErrUnsafeNodeConfig, label)
		}
	}
	return nil
}

func requireExactNestedJSONObjectKeys(body []byte, fields []string, keys []string, label string) error {
	current := json.RawMessage(body)
	for _, field := range fields {
		var object map[string]json.RawMessage
		if err := json.Unmarshal(current, &object); err != nil {
			return fmt.Errorf("%w: %s parent is not an object", ErrUnsafeNodeConfig, label)
		}
		next, ok := object[field]
		if !ok {
			return fmt.Errorf("%w: %s is absent", ErrUnsafeNodeConfig, label)
		}
		current = next
	}
	return requireExactJSONObjectKeys(current, keys, keys, label)
}

func rejectDuplicateJSONKeys(data []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := consumeUniqueJSONValue(decoder); err != nil {
		return err
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON value")
	}
	return nil
}

func consumeUniqueJSONValue(decoder *json.Decoder) error {
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	delimiter, ok := token.(json.Delim)
	if !ok {
		return nil
	}
	switch delimiter {
	case '{':
		seen := make(map[string]struct{})
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return err
			}
			key, ok := keyToken.(string)
			if !ok {
				return errors.New("object key is not a string")
			}
			if _, duplicate := seen[key]; duplicate {
				return errors.New("duplicate object key")
			}
			seen[key] = struct{}{}
			if err := consumeUniqueJSONValue(decoder); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil || closing != json.Delim('}') {
			return errors.New("object is not closed")
		}
	case '[':
		for decoder.More() {
			if err := consumeUniqueJSONValue(decoder); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil || closing != json.Delim(']') {
			return errors.New("array is not closed")
		}
	default:
		return errors.New("unexpected JSON delimiter")
	}
	return nil
}

func requireExactJSONArrayObjectKeys(body []byte, arrayField string, keys []string) error {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(body, &object); err != nil {
		return fmt.Errorf("%w: genesis structure is invalid", ErrUnsafeNodeConfig)
	}
	var entries []json.RawMessage
	if err := json.Unmarshal(object[arrayField], &entries); err != nil || len(entries) != 1 {
		return fmt.Errorf("%w: genesis validator inventory is invalid", ErrUnsafeNodeConfig)
	}
	return requireExactJSONObjectKeys(entries[0], keys, keys, "genesis validator")
}

func requireExactJSONArrayNestedObjectKeys(body []byte, arrayField string, index int, fields []string, keys []string, label string) error {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(body, &object); err != nil {
		return fmt.Errorf("%w: %s parent is invalid", ErrUnsafeNodeConfig, label)
	}
	var entries []json.RawMessage
	if err := json.Unmarshal(object[arrayField], &entries); err != nil || index < 0 || index >= len(entries) {
		return fmt.Errorf("%w: %s array entry is absent", ErrUnsafeNodeConfig, label)
	}
	return requireExactNestedJSONObjectKeys(entries[index], fields, keys, label)
}

func validateLowerSHA256(value string) error {
	if len(value) != sha256.Size*2 || strings.ToLower(value) != value {
		return errors.New("invalid SHA-256")
	}
	decoded, err := hex.DecodeString(value)
	if err != nil || len(decoded) != sha256.Size {
		return errors.New("invalid SHA-256")
	}
	return nil
}

func pathWithin(root string, candidate string) bool {
	relative, err := filepath.Rel(filepath.Clean(root), filepath.Clean(candidate))
	return err == nil && relative != "." && relative != ".." && !filepath.IsAbs(relative) && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}
