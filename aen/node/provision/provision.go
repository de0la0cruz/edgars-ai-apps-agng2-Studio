// Package provision creates the sole fresh D1A runtime identity. It publishes
// a complete private runtime root atomically and can reconcile only the exact
// immutable claim for the same operation. It never overwrites or mutates an
// existing runtime identity.
package provision

import (
	"bytes"
	stded25519 "crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	cmted25519 "github.com/cometbft/cometbft/crypto/ed25519"
	cmtjson "github.com/cometbft/cometbft/libs/json"
	"github.com/cometbft/cometbft/p2p"
	"github.com/cometbft/cometbft/privval"
	cmtTypes "github.com/cometbft/cometbft/types"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

const (
	requestMaxBytes = 4 << 10
	receiptMaxBytes = 4 << 10
	claimMaxBytes   = 8 << 10
	seedBytes       = stded25519.SeedSize
	nonceBytes      = 32

	RequestSchemaVersion = "agng-aen-d1a-provision-request-v2"
	ReceiptSchemaVersion = "agng-aen-d1a-provision-receipt-v2"
	ReceiptKind          = "agng.aen.d1a.provision-receipt.v2"
	ReceiptStatus        = "PROVISIONED_FRESH_ROOT_NON_ACTIVATING"
	claimSchemaVersion   = "agng-aen-d1a-provision-claim-v1"
	claimKind            = "agng.aen.d1a.provision-claim.v1"
	instanceIDDomain     = "agng/aen/d1a/runtime-instance-identity/v1"
	requestDigestDomain  = "agng/aen/d1a/provision-request/v2"
	operationIDDomain    = "agng/aen/d1a/provision-operation/v1"
)

var (
	ErrInvalidRequest = errors.New("invalid AEN D1A provision request")
	ErrRootExists     = errors.New("AEN D1A runtime root already exists")
	ErrUnsafeRoot     = errors.New("unsafe AEN D1A runtime root")
	ErrRecoveryNeeded = errors.New("AEN D1A provision recovery requires manual review")
)

// Request is the complete private input contract. RuntimeRoot is deliberately
// absent from Receipt and must not be supplied through argv or the environment.
type Request struct {
	SchemaVersion     string   `json:"schemaVersion"`
	OperationID       string   `json:"operationId"`
	RuntimeRoot       string   `json:"runtimeRoot"`
	RepositoryRoot    string   `json:"repositoryRoot"`
	SynchronizedRoots []string `json:"synchronizedRoots"`
}

// Receipt contains only public identity and non-activation facts. In
// particular, it contains no private path, private bytes, mnemonic, key digest,
// signing-state digest, or authority token.
type Receipt struct {
	SchemaVersion                         string `json:"schemaVersion"`
	Kind                                  string `json:"kind"`
	Status                                string `json:"status"`
	ChainID                               string `json:"chainId"`
	InitialHeight                         int64  `json:"initialHeight"`
	RuntimeInstanceID                     string `json:"runtimeInstanceId"`
	GenesisSHA256                         string `json:"genesisSha256"`
	ConsensusPublicKeyFingerprintSHA256   string `json:"consensusPublicKeyFingerprintSha256"`
	ValidatorAddressHex                   string `json:"validatorAddressHex"`
	NodeID                                string `json:"nodeId"`
	ActivationAuthority                   string `json:"activationAuthority"`
	TransactionAuthority                  string `json:"transactionAuthority"`
	PrivateMaterialEmittedInPublicReceipt bool   `json:"privateMaterialEmittedInPublicReceipt"`
}

type claimedFile struct {
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type provisionClaim struct {
	SchemaVersion   string        `json:"schemaVersion"`
	Kind            string        `json:"kind"`
	OperationSHA256 string        `json:"operationSha256"`
	RequestSHA256   string        `json:"requestSha256"`
	RootName        string        `json:"rootName"`
	StagingName     string        `json:"stagingName"`
	Receipt         Receipt       `json:"receipt"`
	Files           []claimedFile `json:"files"`
}

type privateMaterial struct {
	genesis       []byte
	nodeKey       []byte
	validatorKey  []byte
	signingState  []byte
	instanceID    string
	consensusID   string
	validatorAddr string
	nodeID        string
}

// DecodeRequest consumes one bounded, closed JSON object. Unknown, duplicate,
// missing, trailing, or noncanonical fields fail before filesystem access.
func DecodeRequest(reader io.Reader) (Request, error) {
	if reader == nil {
		return Request{}, ErrInvalidRequest
	}
	body, err := io.ReadAll(io.LimitReader(reader, requestMaxBytes+1))
	if err != nil || len(body) == 0 || len(body) > requestMaxBytes {
		return Request{}, ErrInvalidRequest
	}
	var fields map[string]json.RawMessage
	requestFields := []string{"operationId", "repositoryRoot", "runtimeRoot", "schemaVersion", "synchronizedRoots"}
	if err := decodeClosedJSONObject(body, requestFields, &fields); err != nil {
		return Request{}, ErrInvalidRequest
	}
	if len(fields) != len(requestFields) {
		return Request{}, ErrInvalidRequest
	}
	for _, name := range requestFields {
		if _, ok := fields[name]; !ok {
			return Request{}, ErrInvalidRequest
		}
	}
	var request Request
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil || decoder.Decode(new(any)) != io.EOF {
		return Request{}, ErrInvalidRequest
	}
	if validateRequest(request) != nil {
		return Request{}, ErrInvalidRequest
	}
	request.SynchronizedRoots = append([]string(nil), request.SynchronizedRoots...)
	return request, nil
}

// Provision generates two independent CSPRNG Ed25519 identities and publishes
// a complete root using an operating-system no-replace rename. A repeated
// operation may recover or replay its exact immutable claim; no other existing
// identity is reused, modified, or replaced.
func Provision(request Request) (Receipt, error) {
	return provision(request, rand.Reader)
}

// MarshalReceipt returns the one bounded canonical public JSON record.
func MarshalReceipt(receipt Receipt) ([]byte, error) {
	if err := validateReceipt(receipt); err != nil {
		return nil, err
	}
	body, err := json.Marshal(receipt)
	if err != nil || len(body) > receiptMaxBytes {
		return nil, errors.New("AEN D1A provision receipt is not encodable")
	}
	return body, nil
}

type provisionCrashPoint uint8

const (
	noInjectedCrash provisionCrashPoint = iota
	crashAfterCompleteStaging
	crashAfterInstallBeforeReceipt
)

var errInjectedProvisionCrash = errors.New("injected AEN D1A provision crash")

func provision(request Request, random io.Reader) (Receipt, error) {
	return provisionWithCrashPoint(request, random, noInjectedCrash)
}

func provisionWithCrashPoint(request Request, random io.Reader, crashPoint provisionCrashPoint) (Receipt, error) {
	if validateRequest(request) != nil || random == nil {
		return Receipt{}, ErrInvalidRequest
	}
	parentPath, rootName, parentIdentity, err := validateRootPolicy(request)
	if err != nil {
		return Receipt{}, err
	}
	parentRoot, err := os.OpenRoot(parentPath)
	if err != nil {
		return Receipt{}, ErrUnsafeRoot
	}
	defer parentRoot.Close()
	if err := validatePrivateDirectory(parentRoot, "."); err != nil {
		return Receipt{}, ErrUnsafeRoot
	}
	openedParent, err := parentRoot.Stat(".")
	if err != nil || !os.SameFile(parentIdentity, openedParent) {
		return Receipt{}, ErrUnsafeRoot
	}

	requestSHA := provisionRequestSHA256(request)
	claimName := provisionClaimName(rootName)
	claim, found, err := inspectProvisionArtifacts(parentRoot, rootName, claimName, requestSHA, operationSHA256(request.OperationID))
	if err != nil {
		return Receipt{}, err
	}
	if found {
		return reconcileProvisionClaim(parentPath, parentIdentity, parentRoot, rootName, claim, crashPoint)
	}
	if _, err := parentRoot.Lstat(rootName); err == nil {
		return Receipt{}, ErrRootExists
	} else if !errors.Is(err, fs.ErrNotExist) {
		return Receipt{}, ErrUnsafeRoot
	}

	material, stagingNonce, err := generatePrivateMaterial(random)
	if err != nil {
		return Receipt{}, errors.New("generate AEN D1A private material")
	}
	defer material.clear()
	receipt, err := receiptForMaterial(material)
	if err != nil {
		return Receipt{}, err
	}
	stagingName := "." + rootName + ".provision-stage-" + stagingNonce
	claim = claimForMaterial(request, rootName, stagingName, receipt, material)
	if err := writeProvisionClaim(parentRoot, claimName, claim); err != nil {
		return Receipt{}, err
	}
	if err := parentRoot.Mkdir(stagingName, 0o700); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	stagingRoot, err := openExactPrivateRoot(parentRoot, stagingName)
	if err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if err := populateStagingRoot(stagingRoot, material); err != nil {
		_ = stagingRoot.Close()
		return Receipt{}, ErrRecoveryNeeded
	}
	if err := stagingRoot.Close(); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if err := verifyClaimedRuntime(parentRoot, stagingName, claim); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if crashPoint == crashAfterCompleteStaging {
		return Receipt{}, errInjectedProvisionCrash
	}
	return installClaimedRuntime(parentPath, parentIdentity, parentRoot, rootName, claim, crashPoint)
}

func generatePrivateMaterial(random io.Reader) (*privateMaterial, string, error) {
	buffer := make([]byte, seedBytes*2+nonceBytes)
	defer clear(buffer)
	if _, err := io.ReadFull(random, buffer); err != nil {
		return nil, "", err
	}
	validatorSeed := buffer[:seedBytes]
	nodeSeed := buffer[seedBytes : seedBytes*2]
	if bytes.Equal(validatorSeed, nodeSeed) {
		return nil, "", errors.New("CSPRNG produced duplicate identity seeds")
	}
	stagingBytes := buffer[seedBytes*2:]

	validatorPrivate := cmted25519.PrivKey(stded25519.NewKeyFromSeed(validatorSeed))
	nodePrivate := cmted25519.PrivKey(stded25519.NewKeyFromSeed(nodeSeed))
	defer clear(validatorPrivate)
	defer clear(nodePrivate)
	validatorPublic := validatorPrivate.PubKey()
	nodeKey := &p2p.NodeKey{PrivKey: nodePrivate}
	if bytes.Equal(validatorPublic.Bytes(), nodeKey.PubKey().Bytes()) {
		return nil, "", errors.New("generated identities are not distinct")
	}

	appState, err := app.CanonicalGenesisAppState(validatorPublic.Bytes())
	if err != nil {
		return nil, "", err
	}
	genesis := &cmtTypes.GenesisDoc{
		GenesisTime:     time.Unix(1, 0).UTC(),
		ChainID:         app.CanonicalChainID,
		InitialHeight:   app.CanonicalInitialHeight,
		ConsensusParams: cmtTypes.DefaultConsensusParams(),
		Validators: []cmtTypes.GenesisValidator{{
			Address: validatorPublic.Address(),
			PubKey:  validatorPublic,
			Power:   1,
			Name:    "agng-aen-d1a-single-validator",
		}},
		AppState: json.RawMessage(appState),
	}
	if err := genesis.ValidateAndComplete(); err != nil {
		return nil, "", err
	}
	genesisBytes, err := cmtjson.MarshalIndent(genesis, "", "  ")
	if err != nil {
		return nil, "", err
	}
	nodeKeyBytes, err := cmtjson.Marshal(nodeKey)
	if err != nil {
		return nil, "", err
	}
	validatorKey := privval.FilePVKey{
		Address: validatorPublic.Address(),
		PubKey:  validatorPublic,
		PrivKey: validatorPrivate,
	}
	validatorKeyBytes, err := cmtjson.MarshalIndent(validatorKey, "", "  ")
	if err != nil {
		clear(nodeKeyBytes)
		return nil, "", err
	}
	signingStateBytes, err := cmtjson.MarshalIndent(privval.FilePVLastSignState{}, "", "  ")
	if err != nil {
		clear(nodeKeyBytes)
		clear(validatorKeyBytes)
		return nil, "", err
	}
	consensusID, err := app.ConsensusPublicKeyFingerprint(validatorPublic.Bytes())
	if err != nil {
		clear(nodeKeyBytes)
		clear(validatorKeyBytes)
		return nil, "", err
	}
	genesisDigest := sha256.Sum256(genesisBytes)
	instanceID := publicRuntimeInstanceID(genesisDigest[:], consensusID, string(nodeKey.ID()))
	return &privateMaterial{
		genesis:       genesisBytes,
		nodeKey:       nodeKeyBytes,
		validatorKey:  validatorKeyBytes,
		signingState:  signingStateBytes,
		instanceID:    instanceID,
		consensusID:   consensusID,
		validatorAddr: strings.ToLower(validatorPublic.Address().String()),
		nodeID:        string(nodeKey.ID()),
	}, hex.EncodeToString(stagingBytes), nil
}

func receiptForMaterial(material *privateMaterial) (Receipt, error) {
	if material == nil {
		return Receipt{}, errors.New("invalid AEN D1A private material")
	}
	genesisDigest := sha256.Sum256(material.genesis)
	receipt := Receipt{
		SchemaVersion:                         ReceiptSchemaVersion,
		Kind:                                  ReceiptKind,
		Status:                                ReceiptStatus,
		ChainID:                               app.CanonicalChainID,
		InitialHeight:                         app.CanonicalInitialHeight,
		RuntimeInstanceID:                     material.instanceID,
		GenesisSHA256:                         hex.EncodeToString(genesisDigest[:]),
		ConsensusPublicKeyFingerprintSHA256:   material.consensusID,
		ValidatorAddressHex:                   material.validatorAddr,
		NodeID:                                material.nodeID,
		ActivationAuthority:                   "NONE",
		TransactionAuthority:                  "DISABLED",
		PrivateMaterialEmittedInPublicReceipt: false,
	}
	if err := validateReceipt(receipt); err != nil {
		return Receipt{}, err
	}
	return receipt, nil
}

func claimForMaterial(request Request, rootName string, stagingName string, receipt Receipt, material *privateMaterial) provisionClaim {
	files := []struct {
		name string
		body []byte
	}{
		{name: "config/genesis.json", body: material.genesis},
		{name: "config/node_key.json", body: material.nodeKey},
		{name: "config/priv_validator_key.json", body: material.validatorKey},
		{name: "data/priv_validator_state.json", body: material.signingState},
	}
	claimed := make([]claimedFile, 0, len(files))
	for _, file := range files {
		digest := sha256.Sum256(file.body)
		claimed = append(claimed, claimedFile{
			Name:   file.name,
			Size:   int64(len(file.body)),
			SHA256: hex.EncodeToString(digest[:]),
		})
	}
	return provisionClaim{
		SchemaVersion:   claimSchemaVersion,
		Kind:            claimKind,
		OperationSHA256: operationSHA256(request.OperationID),
		RequestSHA256:   provisionRequestSHA256(request),
		RootName:        rootName,
		StagingName:     stagingName,
		Receipt:         receipt,
		Files:           claimed,
	}
}

func operationSHA256(operationID string) string {
	hash := sha256.New()
	writeFramed(hash, []byte(operationIDDomain))
	writeFramed(hash, []byte(operationID))
	return hex.EncodeToString(hash.Sum(nil))
}

func provisionRequestSHA256(request Request) string {
	hash := sha256.New()
	writeFramed(hash, []byte(requestDigestDomain))
	writeFramed(hash, []byte(request.SchemaVersion))
	writeFramed(hash, []byte(request.OperationID))
	writeFramed(hash, []byte(request.RuntimeRoot))
	writeFramed(hash, []byte(request.RepositoryRoot))
	roots := append([]string(nil), request.SynchronizedRoots...)
	sort.Strings(roots)
	for _, root := range roots {
		writeFramed(hash, []byte(root))
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func writeFramed(writer io.Writer, value []byte) {
	var length [8]byte
	binary.BigEndian.PutUint64(length[:], uint64(len(value)))
	_, _ = writer.Write(length[:])
	_, _ = writer.Write(value)
}

func provisionClaimName(rootName string) string {
	return "." + rootName + ".provision-claim.json"
}

func inspectProvisionArtifacts(parent *os.Root, rootName string, claimName string, requestSHA string, expectedOperationSHA string) (provisionClaim, bool, error) {
	directory, err := parent.Open(".")
	if err != nil {
		return provisionClaim{}, false, ErrUnsafeRoot
	}
	if err := validateNoExtendedACL(directory); err != nil {
		_ = directory.Close()
		return provisionClaim{}, false, ErrUnsafeRoot
	}
	entries, readErr := directory.ReadDir(-1)
	closeErr := directory.Close()
	if readErr != nil || closeErr != nil {
		return provisionClaim{}, false, ErrUnsafeRoot
	}
	claimPrefix := "." + rootName + ".provision-claim"
	stagePrefix := "." + rootName + ".provision-stage-"
	matchingClaim := false
	stages := make([]string, 0, 1)
	for _, entry := range entries {
		name := entry.Name()
		switch {
		case name == claimName:
			matchingClaim = true
		case strings.HasPrefix(name, claimPrefix):
			return provisionClaim{}, false, ErrRecoveryNeeded
		case strings.HasPrefix(name, stagePrefix):
			stages = append(stages, name)
		}
	}
	if !matchingClaim {
		if len(stages) != 0 {
			return provisionClaim{}, false, ErrRecoveryNeeded
		}
		return provisionClaim{}, false, nil
	}
	body, err := readBoundedPrivate(parent, claimName, claimMaxBytes)
	if err != nil {
		return provisionClaim{}, false, ErrRecoveryNeeded
	}
	defer clear(body)
	claim, err := decodeProvisionClaim(body)
	if err != nil || claim.RootName != rootName || claim.RequestSHA256 != requestSHA || claim.OperationSHA256 != expectedOperationSHA {
		return provisionClaim{}, false, ErrRecoveryNeeded
	}
	if len(stages) > 1 || len(stages) == 1 && stages[0] != claim.StagingName {
		return provisionClaim{}, false, ErrRecoveryNeeded
	}
	return claim, true, nil
}

func writeProvisionClaim(parent *os.Root, name string, claim provisionClaim) error {
	if err := validateProvisionClaim(claim); err != nil {
		return err
	}
	body, err := json.Marshal(claim)
	if err != nil || len(body) == 0 || len(body) > claimMaxBytes {
		return errors.New("encode AEN D1A provision claim")
	}
	defer clear(body)
	if err := writeExclusivePrivate(parent, name, body); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return ErrRecoveryNeeded
		}
		return errors.New("write AEN D1A provision claim")
	}
	if err := syncDirectory(parent, "."); err != nil {
		return ErrRecoveryNeeded
	}
	return nil
}

func decodeProvisionClaim(body []byte) (provisionClaim, error) {
	fields := []string{"files", "kind", "operationSha256", "receipt", "requestSha256", "rootName", "schemaVersion", "stagingName"}
	var raw map[string]json.RawMessage
	if len(body) == 0 || len(body) > claimMaxBytes || decodeClosedJSONObject(body, fields, &raw) != nil {
		return provisionClaim{}, ErrRecoveryNeeded
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	var claim provisionClaim
	if err := decoder.Decode(&claim); err != nil || decoder.Decode(new(any)) != io.EOF || validateProvisionClaim(claim) != nil {
		return provisionClaim{}, ErrRecoveryNeeded
	}
	canonical, err := json.Marshal(claim)
	if err != nil || !bytes.Equal(canonical, body) {
		return provisionClaim{}, ErrRecoveryNeeded
	}
	return claim, nil
}

func validateProvisionClaim(claim provisionClaim) error {
	if claim.SchemaVersion != claimSchemaVersion || claim.Kind != claimKind || !validRootName(claim.RootName) {
		return ErrRecoveryNeeded
	}
	for _, digest := range []string{claim.OperationSHA256, claim.RequestSHA256} {
		if !validSHA256(digest) {
			return ErrRecoveryNeeded
		}
	}
	stagePrefix := "." + claim.RootName + ".provision-stage-"
	if !strings.HasPrefix(claim.StagingName, stagePrefix) || len(claim.StagingName) != len(stagePrefix)+nonceBytes*2 || !validSHA256(claim.StagingName[len(stagePrefix):]) {
		return ErrRecoveryNeeded
	}
	if err := validateReceipt(claim.Receipt); err != nil {
		return ErrRecoveryNeeded
	}
	expectedLimits := map[string]int64{
		"config/genesis.json":            1 << 20,
		"config/node_key.json":           16 << 10,
		"config/priv_validator_key.json": 16 << 10,
		"data/priv_validator_state.json": 16 << 10,
	}
	if len(claim.Files) != len(expectedLimits) {
		return ErrRecoveryNeeded
	}
	seen := make(map[string]struct{}, len(claim.Files))
	for _, file := range claim.Files {
		limit, ok := expectedLimits[file.Name]
		if !ok || file.Size <= 0 || file.Size > limit || !validSHA256(file.SHA256) {
			return ErrRecoveryNeeded
		}
		if _, duplicate := seen[file.Name]; duplicate {
			return ErrRecoveryNeeded
		}
		seen[file.Name] = struct{}{}
		if file.Name == "config/genesis.json" && file.SHA256 != claim.Receipt.GenesisSHA256 {
			return ErrRecoveryNeeded
		}
	}
	return nil
}

func reconcileProvisionClaim(parentPath string, parentIdentity os.FileInfo, parent *os.Root, rootName string, claim provisionClaim, crashPoint provisionCrashPoint) (Receipt, error) {
	rootExists, err := privateEntryExists(parent, rootName)
	if err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	stageExists, err := privateEntryExists(parent, claim.StagingName)
	if err != nil || rootExists == stageExists {
		return Receipt{}, ErrRecoveryNeeded
	}
	if stageExists {
		if err := verifyClaimedRuntime(parent, claim.StagingName, claim); err != nil {
			return Receipt{}, ErrRecoveryNeeded
		}
		return installClaimedRuntime(parentPath, parentIdentity, parent, rootName, claim, crashPoint)
	}
	if err := verifyClaimedRuntime(parent, rootName, claim); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if err := verifyPublishedPathIdentity(parentPath, rootName, parentIdentity, parent); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	return claim.Receipt, nil
}

func installClaimedRuntime(parentPath string, parentIdentity os.FileInfo, parent *os.Root, rootName string, claim provisionClaim, crashPoint provisionCrashPoint) (Receipt, error) {
	if err := verifyClaimedRuntime(parent, claim.StagingName, claim); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if _, err := parent.Lstat(rootName); err == nil {
		return Receipt{}, ErrRootExists
	} else if !errors.Is(err, fs.ErrNotExist) {
		return Receipt{}, ErrUnsafeRoot
	}
	if err := installNoReplace(parent, claim.StagingName, rootName); err != nil {
		if errors.Is(err, fs.ErrExist) || errors.Is(err, syscall.EEXIST) || errors.Is(err, syscall.ENOTEMPTY) {
			return Receipt{}, ErrRootExists
		}
		return Receipt{}, ErrRecoveryNeeded
	}
	if err := syncDirectory(parent, "."); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if crashPoint == crashAfterInstallBeforeReceipt {
		return Receipt{}, errInjectedProvisionCrash
	}
	if err := verifyClaimedRuntime(parent, rootName, claim); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	if err := verifyPublishedPathIdentity(parentPath, rootName, parentIdentity, parent); err != nil {
		return Receipt{}, ErrRecoveryNeeded
	}
	return claim.Receipt, nil
}

func privateEntryExists(root *os.Root, name string) (bool, error) {
	if _, err := root.Lstat(name); err == nil {
		return true, nil
	} else if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	} else {
		return false, err
	}
}

func verifyClaimedRuntime(parent *os.Root, name string, claim provisionClaim) error {
	root, err := openExactPrivateRoot(parent, name)
	if err != nil {
		return err
	}
	defer root.Close()
	for _, directory := range []string{".", "config", "data"} {
		if err := validatePrivateDirectory(root, directory); err != nil {
			return err
		}
	}
	if err := verifyRuntimeInventory(root); err != nil {
		return err
	}
	for _, expected := range claim.Files {
		body, err := readExactPrivate(root, expected.Name, expected.Size)
		if err != nil {
			return err
		}
		digest := sha256.Sum256(body)
		clear(body)
		if hex.EncodeToString(digest[:]) != expected.SHA256 {
			return errors.New("claimed AEN D1A runtime bytes differ")
		}
	}
	return nil
}

func openExactPrivateRoot(parent *os.Root, name string) (*os.Root, error) {
	linked, err := parent.Lstat(name)
	if err != nil || !linked.IsDir() || linked.Mode()&os.ModeSymlink != 0 || linked.Mode().Perm() != 0o700 {
		return nil, ErrUnsafeRoot
	}
	root, err := parent.OpenRoot(name)
	if err != nil {
		return nil, ErrUnsafeRoot
	}
	opened, err := root.Stat(".")
	if err != nil || !os.SameFile(linked, opened) || validatePrivateDirectory(root, ".") != nil {
		_ = root.Close()
		return nil, ErrUnsafeRoot
	}
	linkedAfter, err := parent.Lstat(name)
	if err != nil || !os.SameFile(opened, linkedAfter) {
		_ = root.Close()
		return nil, ErrUnsafeRoot
	}
	return root, nil
}

func publicRuntimeInstanceID(genesisDigest []byte, consensusID string, nodeID string) string {
	hash := sha256.New()
	for _, field := range [][]byte{[]byte(instanceIDDomain), genesisDigest, []byte(consensusID), []byte(nodeID)} {
		var length [8]byte
		binary.BigEndian.PutUint64(length[:], uint64(len(field)))
		_, _ = hash.Write(length[:])
		_, _ = hash.Write(field)
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// DeriveRuntimeInstanceID rederives the public runtime identity without
// loading any private material. It is not an activation or signing authority.
func DeriveRuntimeInstanceID(genesisSHA256 string, consensusPublicKeyFingerprintSHA256 string, nodeID string) (string, error) {
	if !validSHA256(genesisSHA256) || !validSHA256(consensusPublicKeyFingerprintSHA256) || len(nodeID) != 40 || strings.ToLower(nodeID) != nodeID {
		return "", errors.New("invalid AEN D1A public runtime identity input")
	}
	if _, err := hex.DecodeString(nodeID); err != nil {
		return "", errors.New("invalid AEN D1A public runtime node identity")
	}
	genesisDigest, err := hex.DecodeString(genesisSHA256)
	if err != nil {
		return "", errors.New("invalid AEN D1A public genesis identity")
	}
	return publicRuntimeInstanceID(genesisDigest, consensusPublicKeyFingerprintSHA256, nodeID), nil
}

func populateStagingRoot(root *os.Root, material *privateMaterial) error {
	if root == nil || material == nil || validatePrivateDirectory(root, ".") != nil {
		return ErrUnsafeRoot
	}
	for _, directory := range []string{"config", "data"} {
		if err := root.Mkdir(directory, 0o700); err != nil {
			return errors.New("create private AEN D1A directory")
		}
	}
	files := []struct {
		name string
		body []byte
	}{
		{name: "config/genesis.json", body: material.genesis},
		{name: "config/node_key.json", body: material.nodeKey},
		{name: "config/priv_validator_key.json", body: material.validatorKey},
		{name: "data/priv_validator_state.json", body: material.signingState},
	}
	for _, file := range files {
		if err := writeExclusivePrivate(root, file.name, file.body); err != nil {
			return errors.New("write private AEN D1A runtime file")
		}
	}
	for _, directory := range []string{"config", "data", "."} {
		if err := syncDirectory(root, directory); err != nil {
			return errors.New("sync private AEN D1A runtime directory")
		}
	}
	return verifyRuntimeInventory(root)
}

func verifyRuntimeInventory(root *os.Root) error {
	expected := map[string][]string{
		".":      {"config", "data"},
		"config": {"genesis.json", "node_key.json", "priv_validator_key.json"},
		"data":   {"priv_validator_state.json"},
	}
	for directoryName, expectedNames := range expected {
		directory, err := root.Open(directoryName)
		if err != nil {
			return ErrUnsafeRoot
		}
		if err := validateNoExtendedACL(directory); err != nil {
			_ = directory.Close()
			return ErrUnsafeRoot
		}
		entries, readErr := directory.ReadDir(-1)
		closeErr := directory.Close()
		if readErr != nil || closeErr != nil || len(entries) != len(expectedNames) {
			return errors.New("AEN D1A runtime inventory is not exact")
		}
		actualNames := make([]string, 0, len(entries))
		for _, entry := range entries {
			if entry.Type()&os.ModeSymlink != 0 {
				return errors.New("AEN D1A runtime inventory contains a link")
			}
			actualNames = append(actualNames, entry.Name())
		}
		sort.Strings(actualNames)
		sort.Strings(expectedNames)
		if !slicesEqual(actualNames, expectedNames) {
			return errors.New("AEN D1A runtime inventory is not exact")
		}
	}
	return nil
}

func slicesEqual(left []string, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func writeExclusivePrivate(root *os.Root, name string, body []byte) error {
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	success := false
	defer func() {
		_ = file.Close()
		if !success {
			_ = root.Remove(name)
		}
	}()
	for remaining := body; len(remaining) > 0; {
		written, err := file.Write(remaining)
		if err != nil || written <= 0 {
			return errors.New("private file write failed")
		}
		remaining = remaining[written:]
	}
	if err := file.Sync(); err != nil {
		return err
	}
	info, err := file.Stat()
	if err != nil || validatePrivateFile(info, int64(len(body))) != nil || validateNoExtendedACL(file) != nil {
		return errors.New("private file identity failed validation")
	}
	if err := file.Close(); err != nil {
		return err
	}
	success = true
	return nil
}

func readExactPrivate(root *os.Root, name string, size int64) ([]byte, error) {
	linked, err := root.Lstat(name)
	if err != nil || validatePrivateFile(linked, size) != nil {
		return nil, errors.New("private file directory entry is invalid")
	}
	file, err := root.Open(name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(linked, opened) || validatePrivateFile(opened, size) != nil || validateNoExtendedACL(file) != nil {
		return nil, errors.New("private file changed before open")
	}
	body, err := io.ReadAll(io.LimitReader(file, size+1))
	if err != nil || int64(len(body)) != size {
		clear(body)
		return nil, errors.New("private file size changed")
	}
	linkedAfter, err := root.Lstat(name)
	if err != nil || !os.SameFile(opened, linkedAfter) || validatePrivateFile(linkedAfter, size) != nil || validateNoExtendedACL(file) != nil {
		clear(body)
		return nil, errors.New("private file directory entry changed")
	}
	return body, nil
}

func readBoundedPrivate(root *os.Root, name string, maximum int64) ([]byte, error) {
	linked, err := root.Lstat(name)
	if err != nil || linked.Size() <= 0 || linked.Size() > maximum {
		return nil, errors.New("bounded private file identity is invalid")
	}
	return readExactPrivate(root, name, linked.Size())
}

func validateRequest(request Request) error {
	if request.SchemaVersion != RequestSchemaVersion || !validOperationID(request.OperationID) {
		return ErrInvalidRequest
	}
	for _, root := range append([]string{request.RuntimeRoot, request.RepositoryRoot}, request.SynchronizedRoots...) {
		if root == "" || !filepath.IsAbs(root) || filepath.Clean(root) != root {
			return ErrInvalidRequest
		}
	}
	seen := make(map[string]struct{}, len(request.SynchronizedRoots))
	for _, root := range request.SynchronizedRoots {
		key := pathComparisonKey(root)
		if _, duplicate := seen[key]; duplicate {
			return ErrInvalidRequest
		}
		seen[key] = struct{}{}
	}
	return nil
}

func validateRootPolicy(request Request) (string, string, os.FileInfo, error) {
	if validateRequest(request) != nil {
		return "", "", nil, ErrInvalidRequest
	}
	root := request.RuntimeRoot
	if root == "" || !filepath.IsAbs(root) || filepath.Clean(root) != root {
		return "", "", nil, ErrUnsafeRoot
	}
	parent, name := filepath.Split(root)
	parent = filepath.Clean(parent)
	if name == "" || strings.HasPrefix(name, ".") || len(name) > 128 || !validRootName(name) {
		return "", "", nil, ErrUnsafeRoot
	}
	resolvedParent, err := filepath.EvalSymlinks(parent)
	if err != nil || resolvedParent != parent {
		return "", "", nil, ErrUnsafeRoot
	}
	info, err := os.Lstat(parent)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm()&0o077 != 0 {
		return "", "", nil, ErrUnsafeRoot
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		return "", "", nil, ErrUnsafeRoot
	}
	boundaries, err := forbiddenRuntimeBoundaries(request)
	if err != nil {
		return "", "", nil, ErrUnsafeRoot
	}
	for _, boundary := range boundaries {
		if pathWithin(root, boundary) || pathWithin(boundary, root) || pathWithin(parent, boundary) {
			return "", "", nil, ErrUnsafeRoot
		}
	}
	return parent, name, info, nil
}

func forbiddenRuntimeBoundaries(request Request) ([]string, error) {
	boundaries := append([]string{request.RepositoryRoot}, request.SynchronizedRoots...)
	defaults, err := defaultSynchronizedRoots()
	if err != nil {
		return nil, err
	}
	boundaries = append(boundaries, defaults...)
	canonical := make([]string, 0, len(boundaries)*2)
	seen := make(map[string]struct{}, len(boundaries)*2)
	for _, boundary := range boundaries {
		if boundary == "" || !filepath.IsAbs(boundary) || filepath.Clean(boundary) != boundary {
			return nil, ErrUnsafeRoot
		}
		candidates := []string{boundary}
		if resolved, err := filepath.EvalSymlinks(boundary); err == nil {
			candidates = append(candidates, filepath.Clean(resolved))
		} else if !errors.Is(err, fs.ErrNotExist) {
			return nil, ErrUnsafeRoot
		}
		for _, candidate := range candidates {
			key := pathComparisonKey(candidate)
			if _, duplicate := seen[key]; duplicate {
				continue
			}
			seen[key] = struct{}{}
			canonical = append(canonical, candidate)
		}
	}
	return canonical, nil
}

func defaultSynchronizedRoots() ([]string, error) {
	current, err := user.LookupId(strconv.Itoa(os.Geteuid()))
	if err != nil || current.HomeDir == "" || !filepath.IsAbs(current.HomeDir) {
		return nil, ErrUnsafeRoot
	}
	home := filepath.Clean(current.HomeDir)
	roots := []string{
		filepath.Join(home, "Dropbox"),
		filepath.Join(home, "OneDrive"),
		filepath.Join(home, "Nextcloud"),
	}
	if runtime.GOOS == "darwin" {
		roots = append(roots,
			filepath.Join(home, "Library", "Mobile Documents"),
			filepath.Join(home, "Library", "CloudStorage"),
			filepath.Join(home, "Desktop"),
			filepath.Join(home, "Documents"),
		)
	}
	return roots, nil
}

func pathWithin(candidate string, boundary string) bool {
	if runtime.GOOS == "darwin" {
		candidate = strings.ToLower(candidate)
		boundary = strings.ToLower(boundary)
	}
	relative, err := filepath.Rel(boundary, candidate)
	if err != nil {
		return false
	}
	return relative == "." || relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

func pathComparisonKey(value string) string {
	value = filepath.Clean(value)
	if runtime.GOOS == "darwin" {
		return strings.ToLower(value)
	}
	return value
}

func validOperationID(value string) bool {
	if len(value) < 16 || len(value) > 128 {
		return false
	}
	for _, character := range value {
		if character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z' || character >= '0' && character <= '9' || character == '-' || character == '_' {
			continue
		}
		return false
	}
	return true
}

func verifyPublishedPathIdentity(parentPath string, rootName string, expectedParent os.FileInfo, parentRoot *os.Root) error {
	currentParent, err := os.Lstat(parentPath)
	if err != nil || !os.SameFile(expectedParent, currentParent) {
		return ErrUnsafeRoot
	}
	descriptorEntry, err := parentRoot.Lstat(rootName)
	if err != nil {
		return ErrUnsafeRoot
	}
	pathEntry, err := os.Lstat(filepath.Join(parentPath, rootName))
	if err != nil || !os.SameFile(descriptorEntry, pathEntry) || !pathEntry.IsDir() || pathEntry.Mode().Perm() != 0o700 || pathEntry.Mode()&os.ModeSymlink != 0 {
		return ErrUnsafeRoot
	}
	return nil
}

func validRootName(name string) bool {
	for _, character := range name {
		if character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z' || character >= '0' && character <= '9' || character == '-' || character == '_' {
			continue
		}
		return false
	}
	return true
}

func validatePrivateDirectory(root *os.Root, name string) error {
	linked, err := root.Lstat(name)
	if err != nil || !linked.IsDir() || linked.Mode()&os.ModeSymlink != 0 || linked.Mode().Perm() != 0o700 {
		return ErrUnsafeRoot
	}
	stat, ok := linked.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		return ErrUnsafeRoot
	}
	directory, err := root.Open(name)
	if err != nil {
		return ErrUnsafeRoot
	}
	defer directory.Close()
	opened, err := directory.Stat()
	if err != nil || !os.SameFile(linked, opened) || validateNoExtendedACL(directory) != nil {
		return ErrUnsafeRoot
	}
	linkedAfter, err := root.Lstat(name)
	if err != nil || !os.SameFile(opened, linkedAfter) {
		return ErrUnsafeRoot
	}
	return nil
}

func validatePrivateFile(info os.FileInfo, size int64) error {
	if info == nil || !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm() != 0o600 || info.Size() != size {
		return ErrUnsafeRoot
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) || uint64(stat.Nlink) != 1 {
		return ErrUnsafeRoot
	}
	return nil
}

func syncDirectory(root *os.Root, name string) error {
	directory, err := root.Open(name)
	if err != nil {
		return err
	}
	defer directory.Close()
	if err := validateNoExtendedACL(directory); err != nil {
		return err
	}
	return directory.Sync()
}

func validateReceipt(receipt Receipt) error {
	if receipt.SchemaVersion != ReceiptSchemaVersion || receipt.Kind != ReceiptKind || receipt.Status != ReceiptStatus || receipt.ChainID != app.CanonicalChainID || receipt.InitialHeight != app.CanonicalInitialHeight || receipt.ActivationAuthority != "NONE" || receipt.TransactionAuthority != "DISABLED" || receipt.PrivateMaterialEmittedInPublicReceipt {
		return errors.New("invalid AEN D1A provision receipt")
	}
	for _, digest := range []string{receipt.RuntimeInstanceID, receipt.GenesisSHA256, receipt.ConsensusPublicKeyFingerprintSHA256} {
		if len(digest) != sha256.Size*2 || strings.ToLower(digest) != digest {
			return errors.New("invalid AEN D1A provision receipt identity")
		}
		if _, err := hex.DecodeString(digest); err != nil {
			return errors.New("invalid AEN D1A provision receipt identity")
		}
	}
	if len(receipt.ValidatorAddressHex) != 40 || len(receipt.NodeID) != 40 {
		return errors.New("invalid AEN D1A public identity")
	}
	for _, value := range []string{receipt.ValidatorAddressHex, receipt.NodeID} {
		if strings.ToLower(value) != value {
			return errors.New("invalid AEN D1A public identity")
		}
		if _, err := hex.DecodeString(value); err != nil {
			return errors.New("invalid AEN D1A public identity")
		}
	}
	instanceID, err := DeriveRuntimeInstanceID(receipt.GenesisSHA256, receipt.ConsensusPublicKeyFingerprintSHA256, receipt.NodeID)
	if err != nil || receipt.RuntimeInstanceID != instanceID {
		return errors.New("invalid AEN D1A provision receipt identity binding")
	}
	return nil
}

func validSHA256(value string) bool {
	if len(value) != sha256.Size*2 || strings.ToLower(value) != value {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}

func decodeClosedJSONObject(body []byte, allowed []string, destination *map[string]json.RawMessage) error {
	decoder := json.NewDecoder(bytes.NewReader(body))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return ErrInvalidRequest
	}
	fields := make(map[string]json.RawMessage)
	for decoder.More() {
		keyToken, err := decoder.Token()
		if err != nil {
			return ErrInvalidRequest
		}
		key, ok := keyToken.(string)
		if !ok {
			return ErrInvalidRequest
		}
		if _, exists := fields[key]; exists {
			return ErrInvalidRequest
		}
		var raw json.RawMessage
		if err := decoder.Decode(&raw); err != nil {
			return ErrInvalidRequest
		}
		fields[key] = raw
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('}') {
		return ErrInvalidRequest
	}
	if decoder.Decode(new(any)) != io.EOF {
		return ErrInvalidRequest
	}
	keys := make([]string, 0, len(fields))
	for key := range fields {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	expected := append([]string(nil), allowed...)
	sort.Strings(expected)
	if !slicesEqual(keys, expected) {
		return ErrInvalidRequest
	}
	*destination = fields
	return nil
}

func (material *privateMaterial) clear() {
	if material == nil {
		return
	}
	clear(material.nodeKey)
	clear(material.validatorKey)
	clear(material.signingState)
}
