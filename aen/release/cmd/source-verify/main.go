package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	pathpkg "path"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"syscall"
)

const (
	expectedGoVersion       = "go1.25.12"
	expectedBuilderPlatform = "linux/arm64/v8"
	expectedRuntimePlatform = "darwin/arm64"
	lockName                = "source-lock.v1.json"
)

type sourceFile struct {
	Path   string `json:"path"`
	Bytes  int64  `json:"bytes"`
	SHA256 string `json:"sha256"`
}

type sourceLock struct {
	SchemaVersion      int          `json:"schemaVersion"`
	Kind               string       `json:"kind"`
	EntrypointPackages []string     `json:"entrypointPackages"`
	SourceSetSHA256    string       `json:"sourceSetSha256"`
	Files              []sourceFile `json:"files"`
}

type compileBinding struct {
	SchemaVersion         int    `json:"schemaVersion"`
	Kind                  string `json:"kind"`
	Status                string `json:"status"`
	SourceCommit          string `json:"sourceCommit"`
	SourceTree            string `json:"sourceTree"`
	SourceSetSHA256       string `json:"sourceSetSha256"`
	SourceLockSHA256      string `json:"sourceLockSha256"`
	ContextArchiveSHA256  string `json:"contextArchiveSha256"`
	DockerfileSHA256      string `json:"dockerfileSha256"`
	ReleaseContractSHA256 string `json:"releaseContractSha256"`
	ReleaseVerifierSHA256 string `json:"releaseVerifierSha256"`
	ScannerPolicySHA256   string `json:"scannerPolicySha256"`
	GoModSHA256           string `json:"goModSha256"`
	GoSumSHA256           string `json:"goSumSha256"`
	GoToolchain           string `json:"goToolchain"`
	BuilderPlatform       string `json:"builderPlatform"`
	RuntimePlatform       string `json:"runtimePlatform"`
	CGOEnabled            bool   `json:"cgoEnabled"`
	ActivationAuthority   string `json:"activationAuthority"`
}

type options struct {
	sourceRoot              string
	sourceLockPath          string
	dockerfilePath          string
	releaseContractPath     string
	releaseVerifierPath     string
	scannerPolicyPath       string
	outputPath              string
	expectedSourceSet       string
	expectedSourceLock      string
	expectedContextArchive  string
	expectedDockerfile      string
	expectedReleaseContract string
	expectedReleaseVerifier string
	expectedScannerPolicy   string
	expectedGoMod           string
	expectedGoSum           string
	sourceCommit            string
	sourceTree              string
}

func failf(format string, args ...any) error {
	return fmt.Errorf("AEN_D1A_COMPILE_CONTEXT_INVALID: "+format, args...)
}

func validHex(value string, length int) bool {
	if len(value) != length {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil && value == strings.ToLower(value)
}

func statIdentity(info fs.FileInfo) (*syscall.Stat_t, error) {
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return nil, errors.New("unsupported file stat identity")
	}
	return stat, nil
}

func sameFile(left, right fs.FileInfo) bool {
	leftStat, leftErr := statIdentity(left)
	rightStat, rightErr := statIdentity(right)
	if leftErr != nil || rightErr != nil {
		return false
	}
	return left.Mode() == right.Mode() &&
		left.Size() == right.Size() &&
		left.ModTime() == right.ModTime() &&
		leftStat.Dev == rightStat.Dev &&
		leftStat.Ino == rightStat.Ino &&
		leftStat.Nlink == rightStat.Nlink
}

func readStableRegularFile(filePath string) ([]byte, error) {
	before, err := os.Lstat(filePath)
	if err != nil {
		return nil, failf("cannot lstat %s: %v", filePath, err)
	}
	if !before.Mode().IsRegular() || before.Mode()&os.ModeSymlink != 0 {
		return nil, failf("%s must be a regular non-symlink file", filePath)
	}
	beforeStat, err := statIdentity(before)
	if err != nil || beforeStat.Nlink != 1 {
		return nil, failf("%s must have exactly one hard link", filePath)
	}

	file, err := os.OpenFile(filePath, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, failf("cannot open %s without following links: %v", filePath, err)
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !sameFile(before, opened) {
		return nil, failf("%s changed before open", filePath)
	}
	body, err := io.ReadAll(file)
	if err != nil {
		return nil, failf("cannot read %s: %v", filePath, err)
	}
	after, err := file.Stat()
	if err != nil || !sameFile(opened, after) || int64(len(body)) != after.Size() {
		return nil, failf("%s changed while read", filePath)
	}
	return body, nil
}

func digest(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func decodeLock(body []byte) (sourceLock, error) {
	var lock sourceLock
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&lock); err != nil {
		return lock, failf("source lock JSON is invalid: %v", err)
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return lock, failf("source lock must contain exactly one JSON value")
	}
	if lock.SchemaVersion != 1 || lock.Kind != "agng.aen.node.source-lock.v1" ||
		!slices.Equal(lock.EntrypointPackages, []string{"./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"}) {
		return lock, failf("source lock identity or entrypoint is invalid")
	}
	if !validHex(lock.SourceSetSHA256, 64) || len(lock.Files) < 3 {
		return lock, failf("source lock digest or inventory is invalid")
	}
	return lock, nil
}

func canonicalSourcePath(value string) bool {
	return value != "" &&
		value != lockName &&
		!strings.Contains(value, "\\") &&
		!strings.ContainsRune(value, 0) &&
		!pathpkg.IsAbs(value) &&
		pathpkg.Clean(value) == value &&
		!strings.HasPrefix(value, "../") &&
		!strings.Contains(value, "/../")
}

func inventorySource(root string) ([]sourceFile, error) {
	rootInfo, err := os.Lstat(root)
	if err != nil || !rootInfo.IsDir() || rootInfo.Mode()&os.ModeSymlink != 0 {
		return nil, failf("source root must be a non-symlink directory")
	}
	files := make([]sourceFile, 0)
	err = filepath.WalkDir(root, func(current string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return failf("cannot inspect copied source: %v", walkErr)
		}
		if current == root {
			return nil
		}
		relative, err := filepath.Rel(root, current)
		if err != nil {
			return failf("cannot relativize copied source")
		}
		relative = filepath.ToSlash(relative)
		if entry.Type()&os.ModeSymlink != 0 {
			return failf("copied source %s must not be a symlink", relative)
		}
		if entry.IsDir() {
			return nil
		}
		if relative == lockName {
			return nil
		}
		if !canonicalSourcePath(relative) {
			return failf("copied source path %s is not canonical", relative)
		}
		body, err := readStableRegularFile(current)
		if err != nil {
			return err
		}
		if len(body) == 0 {
			return failf("copied source %s must be nonempty", relative)
		}
		files = append(files, sourceFile{Path: relative, Bytes: int64(len(body)), SHA256: digest(body)})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	return files, nil
}

func validateInventory(lock sourceLock, actual []sourceFile, expectedSourceSet string) error {
	if len(lock.Files) != len(actual) {
		return failf("source lock and copied source file counts differ")
	}
	required := map[string]bool{
		"cmd/aend/main.go":              false,
		"cmd/aen-process-probe/main.go": false,
		"cmd/aen-provision/main.go":     false,
		"go.mod":                        false,
		"go.sum":                        false,
	}
	for index, locked := range lock.Files {
		if !canonicalSourcePath(locked.Path) || locked.Bytes <= 0 || !validHex(locked.SHA256, 64) {
			return failf("source lock entry %d is invalid", index)
		}
		if index > 0 && lock.Files[index-1].Path >= locked.Path {
			return failf("source lock entries are duplicated or not sorted")
		}
		if locked != actual[index] {
			return failf("copied source differs from lock at %s", locked.Path)
		}
		if _, ok := required[locked.Path]; ok {
			required[locked.Path] = true
		}
	}
	for filePath, present := range required {
		if !present {
			return failf("source lock omits %s", filePath)
		}
	}
	canonical, err := json.Marshal(actual)
	if err != nil {
		return failf("cannot serialize source inventory")
	}
	actualSet := digest(canonical)
	if actualSet != lock.SourceSetSHA256 || actualSet != expectedSourceSet {
		return failf("copied source-set digest does not match lock and build binding")
	}
	return nil
}

func verifyDigest(filePath, expected, label string) error {
	if !validHex(expected, 64) {
		return failf("%s expected digest is invalid", label)
	}
	body, err := readStableRegularFile(filePath)
	if err != nil {
		return err
	}
	if digest(body) != expected {
		return failf("%s differs from its build binding", label)
	}
	return nil
}

func writeExclusive(filePath string, body []byte) error {
	file, err := os.OpenFile(filePath, os.O_CREATE|os.O_EXCL|os.O_WRONLY|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return failf("cannot create compile binding exclusively: %v", err)
	}
	defer file.Close()
	for len(body) > 0 {
		written, writeErr := file.Write(body)
		if writeErr != nil {
			return failf("cannot write compile binding: %v", writeErr)
		}
		if written == 0 {
			return failf("cannot write compile binding: zero-byte write")
		}
		body = body[written:]
	}
	if err := file.Sync(); err != nil {
		return failf("cannot sync compile binding: %v", err)
	}
	return nil
}

func run(opts options) error {
	if runtime.Version() != expectedGoVersion {
		return failf("Go toolchain is %s, expected %s", runtime.Version(), expectedGoVersion)
	}
	if !validHex(opts.sourceCommit, 40) || !validHex(opts.sourceTree, 40) {
		return failf("source commit/tree bindings are invalid")
	}
	if !validHex(opts.expectedContextArchive, 64) {
		return failf("canonical context archive binding is invalid")
	}
	lockBody, err := readStableRegularFile(opts.sourceLockPath)
	if err != nil {
		return err
	}
	if digest(lockBody) != opts.expectedSourceLock {
		return failf("source lock differs from its build binding")
	}
	lock, err := decodeLock(lockBody)
	if err != nil {
		return err
	}
	actual, err := inventorySource(opts.sourceRoot)
	if err != nil {
		return err
	}
	if err := validateInventory(lock, actual, opts.expectedSourceSet); err != nil {
		return err
	}
	checks := []struct{ path, expected, label string }{
		{opts.dockerfilePath, opts.expectedDockerfile, "release Dockerfile"},
		{opts.releaseContractPath, opts.expectedReleaseContract, "release contract"},
		{opts.releaseVerifierPath, opts.expectedReleaseVerifier, "release verifier"},
		{opts.scannerPolicyPath, opts.expectedScannerPolicy, "scanner policy"},
		{filepath.Join(opts.sourceRoot, "go.mod"), opts.expectedGoMod, "go.mod"},
		{filepath.Join(opts.sourceRoot, "go.sum"), opts.expectedGoSum, "go.sum"},
	}
	for _, check := range checks {
		if err := verifyDigest(check.path, check.expected, check.label); err != nil {
			return err
		}
	}

	binding := compileBinding{
		SchemaVersion:         1,
		Kind:                  "agng.aen.d1a.compile-binding.v1",
		Status:                "COPIED_CONTEXT_VERIFIED_BEFORE_COMPILE",
		SourceCommit:          opts.sourceCommit,
		SourceTree:            opts.sourceTree,
		SourceSetSHA256:       opts.expectedSourceSet,
		SourceLockSHA256:      opts.expectedSourceLock,
		ContextArchiveSHA256:  opts.expectedContextArchive,
		DockerfileSHA256:      opts.expectedDockerfile,
		ReleaseContractSHA256: opts.expectedReleaseContract,
		ReleaseVerifierSHA256: opts.expectedReleaseVerifier,
		ScannerPolicySHA256:   opts.expectedScannerPolicy,
		GoModSHA256:           opts.expectedGoMod,
		GoSumSHA256:           opts.expectedGoSum,
		GoToolchain:           expectedGoVersion,
		BuilderPlatform:       expectedBuilderPlatform,
		RuntimePlatform:       expectedRuntimePlatform,
		CGOEnabled:            false,
		ActivationAuthority:   "NONE",
	}
	body, err := json.MarshalIndent(binding, "", "  ")
	if err != nil {
		return failf("cannot serialize compile binding")
	}
	body = append(body, '\n')
	if err := writeExclusive(opts.outputPath, body); err != nil {
		return err
	}
	return nil
}

func parseOptions() options {
	var opts options
	flag.StringVar(&opts.sourceRoot, "source-root", "", "copied aen/node root")
	flag.StringVar(&opts.sourceLockPath, "source-lock", "", "copied source lock")
	flag.StringVar(&opts.dockerfilePath, "dockerfile", "", "copied release Dockerfile")
	flag.StringVar(&opts.releaseContractPath, "release-contract", "", "copied release contract")
	flag.StringVar(&opts.releaseVerifierPath, "release-verifier", "", "copied release verifier source")
	flag.StringVar(&opts.scannerPolicyPath, "scanner-policy", "", "copied scanner policy")
	flag.StringVar(&opts.outputPath, "output", "", "compile-binding output")
	flag.StringVar(&opts.expectedSourceSet, "expected-source-set", "", "source-set SHA-256")
	flag.StringVar(&opts.expectedSourceLock, "expected-source-lock", "", "source-lock SHA-256")
	flag.StringVar(&opts.expectedContextArchive, "expected-context-archive", "", "canonical context archive SHA-256")
	flag.StringVar(&opts.expectedDockerfile, "expected-dockerfile", "", "Dockerfile SHA-256")
	flag.StringVar(&opts.expectedReleaseContract, "expected-release-contract", "", "release contract SHA-256")
	flag.StringVar(&opts.expectedReleaseVerifier, "expected-release-verifier", "", "release verifier SHA-256")
	flag.StringVar(&opts.expectedScannerPolicy, "expected-scanner-policy", "", "scanner policy SHA-256")
	flag.StringVar(&opts.expectedGoMod, "expected-go-mod", "", "go.mod SHA-256")
	flag.StringVar(&opts.expectedGoSum, "expected-go-sum", "", "go.sum SHA-256")
	flag.StringVar(&opts.sourceCommit, "source-commit", "", "source commit")
	flag.StringVar(&opts.sourceTree, "source-tree", "", "source tree")
	flag.Parse()
	return opts
}

func main() {
	opts := parseOptions()
	if flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "AEN_D1A_COMPILE_CONTEXT_INVALID: positional arguments are forbidden")
		os.Exit(1)
	}
	if err := run(opts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
