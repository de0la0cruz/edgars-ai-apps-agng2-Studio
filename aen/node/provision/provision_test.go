package provision

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	cmtjson "github.com/cometbft/cometbft/libs/json"
	"github.com/cometbft/cometbft/p2p"
	"github.com/cometbft/cometbft/privval"
	cmtTypes "github.com/cometbft/cometbft/types"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
)

func TestProvisionCreatesExactFreshIdentityWithoutPrivateReceiptMaterial(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "d1a-instance")
	receipt, err := Provision(validRequest(root))
	if err != nil {
		t.Fatal(err)
	}
	if receipt.Status != ReceiptStatus || receipt.ActivationAuthority != "NONE" || receipt.TransactionAuthority != "DISABLED" || receipt.PrivateMaterialEmittedInPublicReceipt {
		t.Fatalf("unexpected receipt authority: %+v", receipt)
	}

	assertPrivateDirectory(t, root)
	assertPrivateDirectory(t, filepath.Join(root, "config"))
	assertPrivateDirectory(t, filepath.Join(root, "data"))
	paths := []string{
		filepath.Join(root, "config", "genesis.json"),
		filepath.Join(root, "config", "node_key.json"),
		filepath.Join(root, "config", "priv_validator_key.json"),
		filepath.Join(root, "data", "priv_validator_state.json"),
	}
	for _, path := range paths {
		assertPrivateFile(t, path)
	}

	genesis, err := cmtTypes.GenesisDocFromFile(paths[0])
	if err != nil {
		t.Fatal(err)
	}
	if genesis.ChainID != app.CanonicalChainID || genesis.InitialHeight != app.CanonicalInitialHeight || !genesis.GenesisTime.Equal(time.Unix(1, 0).UTC()) || len(genesis.Validators) != 1 || genesis.Validators[0].Power != 1 || genesis.Validators[0].Name != "agng-aen-d1a-single-validator" {
		t.Fatalf("unexpected genesis identity: %+v", genesis)
	}
	if !reflect.DeepEqual(genesis.ConsensusParams, cmtTypes.DefaultConsensusParams()) {
		t.Fatal("genesis consensus parameters differ from the exact D1A default")
	}
	state, canonicalState, err := app.ParseGenesisAppState(genesis.AppState)
	if err != nil {
		t.Fatal(err)
	}
	if state.ChainID != app.CanonicalChainID || state.SelfBondIdentityCommitment.ConsensusPower != 1 || state.SelfBondIdentityCommitment.BankBalanceCreated || state.SelfBondIdentityCommitment.StakingValidatorCreated || state.SelfBondIdentityCommitment.DelegationCreated || state.SelfBondIdentityCommitment.TokenWeightedPower || state.SelfBondIdentityCommitment.Spendable {
		t.Fatalf("unexpected genesis application state: %+v", state)
	}
	expectedState, err := app.CanonicalGenesisAppState(genesis.Validators[0].PubKey.Bytes())
	if err != nil || !bytes.Equal(canonicalState, expectedState) {
		t.Fatal("genesis does not bind the exact canonical D1A application identity")
	}

	nodeKey, err := p2p.LoadNodeKey(paths[1])
	if err != nil {
		t.Fatal(err)
	}
	validatorBody, err := os.ReadFile(paths[2])
	if err != nil {
		t.Fatal(err)
	}
	var validatorKey privval.FilePVKey
	if err := cmtjson.Unmarshal(validatorBody, &validatorKey); err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(nodeKey.PubKey().Bytes(), validatorKey.PubKey.Bytes()) || bytes.Equal(nodeKey.PrivKey.Bytes(), validatorKey.PrivKey.Bytes()) {
		t.Fatal("node and validator identities are not distinct")
	}
	if !bytes.Equal(validatorKey.Address, validatorKey.PubKey.Address()) || !bytes.Equal(validatorKey.PubKey.Bytes(), validatorKey.PrivKey.PubKey().Bytes()) || !bytes.Equal(genesis.Validators[0].PubKey.Bytes(), validatorKey.PubKey.Bytes()) {
		t.Fatal("validator key, address, and genesis identity are inconsistent")
	}
	stateBody, err := os.ReadFile(paths[3])
	if err != nil {
		t.Fatal(err)
	}
	var signingState privval.FilePVLastSignState
	if err := cmtjson.Unmarshal(stateBody, &signingState); err != nil {
		t.Fatal(err)
	}
	if signingState.Height != 0 || signingState.Round != 0 || signingState.Step != 0 || len(signingState.Signature) != 0 || len(signingState.SignBytes) != 0 {
		t.Fatalf("signing state is not exact height zero: %+v", signingState)
	}

	receiptBody, err := MarshalReceipt(receipt)
	if err != nil {
		t.Fatal(err)
	}
	for label, forbidden := range map[string]string{
		"runtime root":          root,
		"validator private key": base64.StdEncoding.EncodeToString(validatorKey.PrivKey.Bytes()),
		"node private key":      base64.StdEncoding.EncodeToString(nodeKey.PrivKey.Bytes()),
	} {
		if bytes.Contains(receiptBody, []byte(forbidden)) {
			t.Fatalf("receipt contains %s", label)
		}
	}
	if !json.Valid(receiptBody) || len(receiptBody) > receiptMaxBytes {
		t.Fatal("receipt is not bounded valid JSON")
	}
	genesisBody, err := os.ReadFile(paths[0])
	if err != nil {
		t.Fatal(err)
	}
	genesisDigest := sha256.Sum256(genesisBody)
	if receipt.RuntimeInstanceID != publicRuntimeInstanceID(genesisDigest[:], receipt.ConsensusPublicKeyFingerprintSHA256, receipt.NodeID) {
		t.Fatal("runtime instance identity is not rederivable from public root identity")
	}
}

func TestProvisionConcurrentExactlyOneWinner(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "one-winner")
	const contenders = 16
	start := make(chan struct{})
	errorsByContender := make([]error, contenders)
	var group sync.WaitGroup
	for contender := range contenders {
		group.Add(1)
		go func(index int) {
			defer group.Done()
			<-start
			request := validRequest(root)
			request.OperationID = fmt.Sprintf("operation-contender-%04d", index)
			_, errorsByContender[index] = Provision(request)
		}(contender)
	}
	close(start)
	group.Wait()
	winners := 0
	losers := 0
	for _, err := range errorsByContender {
		switch {
		case err == nil:
			winners++
		case errors.Is(err, ErrRootExists), errors.Is(err, ErrRecoveryNeeded):
			losers++
		default:
			t.Fatalf("unexpected contender error: %v", err)
		}
	}
	if winners != 1 || losers != contenders-1 {
		t.Fatalf("winners=%d losers=%d, want 1/%d", winners, losers, contenders-1)
	}
	entries, err := os.ReadDir(parent)
	if err != nil {
		t.Fatal(err)
	}
	rootEntries := 0
	claimEntries := 0
	stageEntries := 0
	for _, entry := range entries {
		switch {
		case entry.Name() == filepath.Base(root):
			rootEntries++
		case strings.Contains(entry.Name(), ".provision-claim"):
			claimEntries++
		case strings.Contains(entry.Name(), ".provision-stage-"):
			stageEntries++
		}
	}
	if rootEntries != 1 || claimEntries != 1 || stageEntries != 0 {
		t.Fatalf("partial staging roots remain: %+v", entries)
	}
}

func TestProvisionRejectsEveryPreexistingRootIdentity(t *testing.T) {
	tests := map[string]func(t *testing.T, parent string, root string){
		"private directory": func(t *testing.T, _ string, root string) {
			if err := os.Mkdir(root, 0o700); err != nil {
				t.Fatal(err)
			}
		},
		"wrong-mode directory": func(t *testing.T, _ string, root string) {
			if err := os.Mkdir(root, 0o755); err != nil {
				t.Fatal(err)
			}
		},
		"symlink": func(t *testing.T, parent string, root string) {
			target := filepath.Join(parent, "target")
			if err := os.Mkdir(target, 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(target, root); err != nil {
				t.Fatal(err)
			}
		},
		"regular file": func(t *testing.T, _ string, root string) {
			if err := os.WriteFile(root, []byte("preserve"), 0o600); err != nil {
				t.Fatal(err)
			}
		},
		"hardlinked file": func(t *testing.T, parent string, root string) {
			first := filepath.Join(parent, "first")
			if err := os.WriteFile(first, []byte("preserve"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Link(first, root); err != nil {
				t.Fatal(err)
			}
		},
	}
	for name, setup := range tests {
		t.Run(name, func(t *testing.T) {
			parent := privateTestParent(t)
			root := filepath.Join(parent, "existing")
			setup(t, parent, root)
			before, err := os.Lstat(root)
			if err != nil {
				t.Fatal(err)
			}
			_, err = Provision(validRequest(root))
			if !errors.Is(err, ErrRootExists) {
				t.Fatalf("error=%v, want ErrRootExists", err)
			}
			after, err := os.Lstat(root)
			if err != nil || !os.SameFile(before, after) {
				t.Fatal("preexisting root identity changed")
			}
		})
	}
}

func TestProvisionRejectsSymlinkParentAndUnsafeParentMode(t *testing.T) {
	privateParent := privateTestParent(t)
	aliasParent := filepath.Join(filepath.Dir(privateParent), "parent-alias")
	if err := os.Symlink(privateParent, aliasParent); err != nil {
		t.Fatal(err)
	}
	defer os.Remove(aliasParent)
	if _, err := Provision(validRequest(filepath.Join(aliasParent, "instance"))); !errors.Is(err, ErrUnsafeRoot) {
		t.Fatalf("symlink-parent error=%v, want ErrUnsafeRoot", err)
	}

	unsafeParent := privateTestParent(t)
	if err := os.Chmod(unsafeParent, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := Provision(validRequest(filepath.Join(unsafeParent, "instance"))); !errors.Is(err, ErrUnsafeRoot) {
		t.Fatalf("unsafe-mode error=%v, want ErrUnsafeRoot", err)
	}
}

func TestProvisionRandomFailureLeavesNoRootOrStagingState(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "failed")
	random := io.MultiReader(bytes.NewReader(bytes.Repeat([]byte{1}, 17)), errorReader{})
	if _, err := provision(validRequest(root), random); err == nil {
		t.Fatal("partial CSPRNG read unexpectedly provisioned a root")
	}
	if _, err := os.Lstat(root); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("failed provisioning left a target root: %v", err)
	}
	entries, err := os.ReadDir(parent)
	if err != nil || len(entries) != 0 {
		t.Fatalf("failed provisioning left partial entries: %+v, %v", entries, err)
	}
}

func TestProvisionRecoversCompleteStagingAndReemitsTheExactReceipt(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "recover-staged")
	request := validRequest(root)
	if _, err := provisionWithCrashPoint(request, rand.Reader, crashAfterCompleteStaging); !errors.Is(err, errInjectedProvisionCrash) {
		t.Fatalf("staging crash error=%v, want injected crash", err)
	}
	recovered, err := Provision(request)
	if err != nil {
		t.Fatal(err)
	}
	replayed, err := Provision(request)
	if err != nil || !reflect.DeepEqual(recovered, replayed) {
		t.Fatal("same operation did not re-emit the exact recovered receipt")
	}
	entries, err := os.ReadDir(parent)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.Contains(entry.Name(), ".provision-stage-") {
			t.Fatal("recovery left a staging root")
		}
	}
}

func TestProvisionRecoversInstalledRootAfterReceiptAmbiguity(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "recover-installed")
	request := validRequest(root)
	if _, err := provisionWithCrashPoint(request, rand.Reader, crashAfterInstallBeforeReceipt); !errors.Is(err, errInjectedProvisionCrash) {
		t.Fatalf("installed crash error=%v, want injected crash", err)
	}
	first, err := Provision(request)
	if err != nil {
		t.Fatal(err)
	}
	second, err := Provision(request)
	if err != nil || !reflect.DeepEqual(first, second) {
		t.Fatal("installed-root replay changed the public receipt")
	}
}

func TestProvisionConflictsRemainFailClosedForManualRecovery(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "conflicting-recovery")
	request := validRequest(root)
	if _, err := provisionWithCrashPoint(request, rand.Reader, crashAfterCompleteStaging); !errors.Is(err, errInjectedProvisionCrash) {
		t.Fatalf("staging crash error=%v, want injected crash", err)
	}
	otherOperation := request
	otherOperation.OperationID = "different-operation-0002"
	if _, err := Provision(otherOperation); !errors.Is(err, ErrRecoveryNeeded) {
		t.Fatalf("other-operation error=%v, want ErrRecoveryNeeded", err)
	}
	alteredPolicy := request
	alteredPolicy.SynchronizedRoots = []string{filepath.Join(parent, "unrelated-synchronized-root")}
	if _, err := Provision(alteredPolicy); !errors.Is(err, ErrRecoveryNeeded) {
		t.Fatalf("altered-policy error=%v, want ErrRecoveryNeeded", err)
	}
}

func TestProvisionRejectsCorruptStagingAndClaimSubstitution(t *testing.T) {
	parent := privateTestParent(t)
	root := filepath.Join(parent, "corrupt-recovery")
	request := validRequest(root)
	if _, err := provisionWithCrashPoint(request, rand.Reader, crashAfterCompleteStaging); !errors.Is(err, errInjectedProvisionCrash) {
		t.Fatalf("staging crash error=%v, want injected crash", err)
	}
	claimPath := filepath.Join(parent, provisionClaimName(filepath.Base(root)))
	claimBody, err := os.ReadFile(claimPath)
	if err != nil {
		t.Fatal(err)
	}
	claim, err := decodeProvisionClaim(claimBody)
	clear(claimBody)
	if err != nil {
		t.Fatal(err)
	}
	keyPath := filepath.Join(parent, claim.StagingName, "config", "node_key.json")
	if err := os.WriteFile(keyPath, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Provision(request); !errors.Is(err, ErrRecoveryNeeded) {
		t.Fatalf("corrupt staging error=%v, want ErrRecoveryNeeded", err)
	}

	claim.Receipt.RuntimeInstanceID = strings.Repeat("0", sha256.Size*2)
	claimBody, err = json.Marshal(claim)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(claimPath, claimBody, 0o600); err != nil {
		clear(claimBody)
		t.Fatal(err)
	}
	clear(claimBody)
	if _, err := Provision(request); !errors.Is(err, ErrRecoveryNeeded) {
		t.Fatalf("substituted claim error=%v, want ErrRecoveryNeeded", err)
	}
	if _, err := os.Lstat(root); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("conflicting recovery unexpectedly published a runtime root")
	}
}

func TestProvisionRejectsRepositoryAndSynchronizedRuntimeRoots(t *testing.T) {
	boundary := privateTestParent(t)
	runtimeParent := filepath.Join(boundary, "runtime-parent")
	if err := os.Mkdir(runtimeParent, 0o700); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(runtimeParent, "instance")
	request := validRequest(root)
	request.SynchronizedRoots = []string{boundary}
	if _, err := Provision(request); !errors.Is(err, ErrUnsafeRoot) {
		t.Fatalf("synchronized-root error=%v, want ErrUnsafeRoot", err)
	}
	request.SynchronizedRoots = nil
	request.RepositoryRoot = boundary
	if _, err := Provision(request); !errors.Is(err, ErrUnsafeRoot) {
		t.Fatalf("repository-root error=%v, want ErrUnsafeRoot", err)
	}
	entries, err := os.ReadDir(runtimeParent)
	if err != nil || len(entries) != 0 {
		t.Fatal("rejected root policy created provision artifacts")
	}
}

func TestProvisionRejectsRepositoryOrSynchronizedRootNestedInsideProspectiveRuntime(t *testing.T) {
	for _, test := range []struct {
		name      string
		configure func(request *Request, runtimeRoot string)
	}{
		{
			name: "repository",
			configure: func(request *Request, runtimeRoot string) {
				request.RepositoryRoot = filepath.Join(runtimeRoot, "future-repository")
			},
		},
		{
			name: "synchronized root",
			configure: func(request *Request, runtimeRoot string) {
				request.SynchronizedRoots = []string{filepath.Join(runtimeRoot, "future-synchronized-root")}
			},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			parent := privateTestParent(t)
			runtimeRoot := filepath.Join(parent, "prospective-runtime")
			request := validRequest(runtimeRoot)
			test.configure(&request, runtimeRoot)
			if _, err := Provision(request); !errors.Is(err, ErrUnsafeRoot) {
				t.Fatalf("nested-boundary error=%v, want ErrUnsafeRoot", err)
			}
			entries, err := os.ReadDir(parent)
			if err != nil || len(entries) != 0 {
				t.Fatalf("rejected nested boundary created provision artifacts: %+v, %v", entries, err)
			}
		})
	}
}

func TestMarshalReceiptRejectsRuntimeInstanceSubstitution(t *testing.T) {
	parent := privateTestParent(t)
	receipt, err := Provision(validRequest(filepath.Join(parent, "receipt-binding")))
	if err != nil {
		t.Fatal(err)
	}
	receipt.RuntimeInstanceID = strings.Repeat("0", sha256.Size*2)
	if _, err := MarshalReceipt(receipt); err == nil {
		t.Fatal("internally inconsistent runtime instance identity was accepted")
	}
}

func TestDecodeRequestIsClosedAndBounded(t *testing.T) {
	root := "/private/example"
	repository := "/private/repository"
	valid := `{"schemaVersion":"` + RequestSchemaVersion + `","operationId":"operation-fixture-0001","runtimeRoot":"` + root + `","repositoryRoot":"` + repository + `","synchronizedRoots":[]}`
	request, err := DecodeRequest(strings.NewReader(valid))
	if err != nil || request.RuntimeRoot != root {
		t.Fatalf("valid request failed: %+v %v", request, err)
	}
	invalid := []string{
		`{}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `"}`,
		`{"schemaVersion":"wrong","operationId":"operation-fixture-0001","runtimeRoot":"` + root + `","repositoryRoot":"` + repository + `","synchronizedRoots":[]}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","operationId":"short","runtimeRoot":"` + root + `","repositoryRoot":"` + repository + `","synchronizedRoots":[]}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","operationId":"operation-fixture-0001","runtimeRoot":"` + root + `","repositoryRoot":"` + repository + `","synchronizedRoots":[],"unknown":true}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","schemaVersion":"` + RequestSchemaVersion + `","operationId":"operation-fixture-0001","runtimeRoot":"` + root + `","repositoryRoot":"` + repository + `","synchronizedRoots":[]}`,
		valid + ` {}`,
	}
	for _, body := range invalid {
		if _, err := DecodeRequest(strings.NewReader(body)); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("request %q error=%v, want ErrInvalidRequest", body, err)
		}
	}
	if _, err := DecodeRequest(strings.NewReader(strings.Repeat(" ", requestMaxBytes+1))); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("oversized error=%v, want ErrInvalidRequest", err)
	}
}

func validRequest(root string) Request {
	return Request{
		SchemaVersion:     RequestSchemaVersion,
		OperationID:       "operation-fixture-0001",
		RuntimeRoot:       root,
		RepositoryRoot:    filepath.Join(filepath.Dir(root), "repository-policy-boundary"),
		SynchronizedRoots: []string{},
	}
}

func privateTestParent(t *testing.T) string {
	t.Helper()
	parent, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(parent, 0o700); err != nil {
		t.Fatal(err)
	}
	return parent
}

func assertPrivateDirectory(t *testing.T, path string) {
	t.Helper()
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0o700 || info.Mode()&os.ModeSymlink != 0 {
		t.Fatalf("private directory metadata is invalid: %+v %v", info, err)
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		t.Fatal("private directory is not owned by the effective user")
	}
}

func assertPrivateFile(t *testing.T, path string) {
	t.Helper()
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 || info.Mode()&os.ModeSymlink != 0 {
		t.Fatalf("private file metadata is invalid: %+v %v", info, err)
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) || uint64(stat.Nlink) != 1 {
		t.Fatal("private file has invalid ownership or link count")
	}
}

type errorReader struct{}

func (errorReader) Read([]byte) (int, error) {
	return 0, errors.New("injected entropy failure")
}
