package aennode

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/app"
	"github.com/de0la0cruz/agng-corpus-architect/aen/node/provision"
)

func TestProvisionedRootBindsToExactNodeRuntime(t *testing.T) {
	parent, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(parent, 0o700); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(parent, "bindable")
	receipt, err := provision.Provision(provision.Request{
		SchemaVersion:     provision.RequestSchemaVersion,
		OperationID:       "integration-operation-0001",
		RuntimeRoot:       root,
		RepositoryRoot:    filepath.Join(parent, "repository-policy-boundary"),
		SynchronizedRoots: []string{},
	})
	if err != nil {
		t.Fatal(err)
	}
	config, err := newLoopbackConfig(root)
	if err != nil {
		t.Fatal(err)
	}
	files := runtimeFiles{
		GenesisPath:      config.GenesisFile(),
		NodeKeyPath:      config.NodeKeyFile(),
		ValidatorKeyPath: config.PrivValidatorKeyFile(),
		SigningStatePath: config.PrivValidatorStateFile(),
	}
	digests := runtimeFileDigests{
		GenesisSHA256:      digestFile(t, files.GenesisPath),
		NodeKeySHA256:      digestFile(t, files.NodeKeyPath),
		ValidatorKeySHA256: digestFile(t, files.ValidatorKeyPath),
		SigningStateSHA256: digestFile(t, files.SigningStatePath),
	}
	binding, err := bindRuntimeFiles(root, files, digests)
	if err != nil {
		t.Fatal(err)
	}
	defer binding.close()
	if err := binding.verifyUnchanged(); err != nil {
		t.Fatal(err)
	}
	fingerprint, err := app.ConsensusPublicKeyFingerprint(binding.privValidator.public.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	observedFingerprint, err := validateBoundRuntimeInstanceIdentity(binding, receipt.RuntimeInstanceID)
	if err != nil || observedFingerprint != fingerprint {
		t.Fatal("real provisioned root did not satisfy the inherited runtime identity gate")
	}
	if _, err := validateBoundRuntimeInstanceIdentity(binding, strings.Repeat("0", sha256.Size*2)); err == nil {
		t.Fatal("substituted runtime instance identity passed the inherited runtime identity gate")
	}
	if fingerprint != receipt.ConsensusPublicKeyFingerprintSHA256 || receipt.GenesisSHA256 != digests.GenesisSHA256 {
		t.Fatal("public provision receipt does not match the bindable runtime identity")
	}
	nodeID := string(binding.nodeKey.ID())
	validatorAddress := strings.ToLower(binding.privValidator.public.Address().String())
	instanceID, err := provision.DeriveRuntimeInstanceID(digests.GenesisSHA256, fingerprint, nodeID)
	if err != nil {
		t.Fatal(err)
	}
	if receipt.NodeID != nodeID || receipt.ValidatorAddressHex != validatorAddress || receipt.RuntimeInstanceID != instanceID {
		t.Fatal("public provision receipt does not bind every loaded runtime identity")
	}
}

func digestFile(t *testing.T, path string) string {
	t.Helper()
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(body)
	return hex.EncodeToString(digest[:])
}
