// Package securefile provides descriptor-relative reads and durable atomic
// replacement for the small private files owned by the D1A node. All path
// traversal is delegated to os.Root, whose Unix implementation retains a
// directory descriptor and resolves each component with openat-style calls.
package securefile

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
)

const temporaryNonceBytes = 16

// ValidateDirectory verifies that root still denotes a private directory
// owned by the effective user. Opening "." is descriptor-relative and also
// provides the handle used for directory fsync after a rename.
func ValidateDirectory(root *os.Root) error {
	if root == nil {
		return errors.New("directory root is nil")
	}
	directory, err := root.Open(".")
	if err != nil {
		return fmt.Errorf("open directory descriptor: %w", err)
	}
	defer directory.Close()
	info, err := directory.Stat()
	if err != nil {
		return fmt.Errorf("inspect directory descriptor: %w", err)
	}
	if !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return errors.New("directory must be private")
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		return errors.New("directory must be owned by the effective user")
	}
	return nil
}

// ReadPrivate reads one regular 0600, single-link file through a retained
// directory capability and proves that its directory entry did not change
// before, during, or immediately after the read.
func ReadPrivate(root *os.Root, name string, maxBytes int64) ([]byte, os.FileInfo, error) {
	if err := validateName(name); err != nil {
		return nil, nil, err
	}
	if maxBytes < 0 {
		return nil, nil, errors.New("negative byte limit")
	}
	if err := ValidateDirectory(root); err != nil {
		return nil, nil, err
	}
	linkedBefore, err := root.Lstat(name)
	if err != nil {
		return nil, nil, err
	}
	if err := ValidatePrivateFileInfo(linkedBefore); err != nil {
		return nil, nil, err
	}
	file, err := root.Open(name)
	if err != nil {
		return nil, nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil {
		return nil, nil, err
	}
	if err := ValidatePrivateFileInfo(opened); err != nil || !os.SameFile(linkedBefore, opened) {
		return nil, nil, errors.New("file changed before descriptor-relative open")
	}
	body, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil || int64(len(body)) > maxBytes {
		return nil, nil, errors.New("file is unreadable or exceeds its byte limit")
	}
	openedAfter, err := file.Stat()
	if err != nil {
		return nil, nil, err
	}
	if err := ValidatePrivateFileInfo(openedAfter); err != nil || !os.SameFile(opened, openedAfter) || int64(len(body)) != openedAfter.Size() {
		return nil, nil, errors.New("file changed while being read")
	}
	linkedAfter, err := root.Lstat(name)
	if err != nil || !os.SameFile(openedAfter, linkedAfter) {
		return nil, nil, errors.New("file directory entry changed while being read")
	}
	return bytes.Clone(body), openedAfter, nil
}

// AtomicWritePrivate durably replaces one private file through a retained
// directory capability. Success means the temporary file and containing
// directory were synced and the exact final bytes were reopened and checked.
func AtomicWritePrivate(root *os.Root, name string, data []byte, maxBytes int64) error {
	if err := validateName(name); err != nil {
		return err
	}
	if maxBytes < 0 || int64(len(data)) > maxBytes {
		return errors.New("refusing file content outside its byte limit")
	}
	if err := ValidateDirectory(root); err != nil {
		return err
	}
	if info, err := root.Lstat(name); err == nil {
		if err := ValidatePrivateFileInfo(info); err != nil {
			return err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}

	temporary, file, err := createTemporary(root, name)
	if err != nil {
		return err
	}
	removeTemporary := true
	defer func() {
		_ = file.Close()
		if removeTemporary {
			_ = root.Remove(temporary)
		}
	}()

	if err := writeAll(file, data); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return fmt.Errorf("sync temporary file: %w", err)
	}
	info, err := file.Stat()
	if err != nil {
		return fmt.Errorf("inspect temporary file: %w", err)
	}
	if err := ValidatePrivateFileInfo(info); err != nil || info.Size() != int64(len(data)) {
		return errors.New("temporary file identity or size is invalid")
	}
	if err := file.Close(); err != nil {
		return fmt.Errorf("close temporary file: %w", err)
	}
	if err := root.Rename(temporary, name); err != nil {
		return fmt.Errorf("descriptor-relative atomic replacement: %w", err)
	}
	removeTemporary = false
	if err := syncDirectory(root); err != nil {
		return err
	}

	actual, _, err := ReadPrivate(root, name, maxBytes)
	if err != nil {
		return fmt.Errorf("reopen durable file: %w", err)
	}
	if !bytes.Equal(actual, data) {
		return errors.New("durable file content mismatch")
	}
	return syncDirectory(root)
}

// ValidatePrivateFileInfo enforces the filesystem identity used by all D1A
// private runtime files.
func ValidatePrivateFileInfo(info os.FileInfo) error {
	if info == nil || !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm() != 0o600 {
		return errors.New("file must be a non-symlink regular file with mode 0600")
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || uint64(stat.Nlink) != 1 {
		return errors.New("file must have exactly one hard link")
	}
	if stat.Uid != uint32(os.Geteuid()) {
		return errors.New("file must be owned by the effective user")
	}
	return nil
}

func createTemporary(root *os.Root, destination string) (string, *os.File, error) {
	for range 8 {
		var nonce [temporaryNonceBytes]byte
		if _, err := io.ReadFull(rand.Reader, nonce[:]); err != nil {
			return "", nil, fmt.Errorf("generate temporary filename: %w", err)
		}
		name := "." + destination + ".tmp-" + hex.EncodeToString(nonce[:])
		file, err := root.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600)
		if err == nil {
			return name, file, nil
		}
		if !errors.Is(err, fs.ErrExist) {
			return "", nil, fmt.Errorf("create descriptor-relative temporary file: %w", err)
		}
	}
	return "", nil, errors.New("temporary filename collision limit exceeded")
}

func syncDirectory(root *os.Root) error {
	directory, err := root.Open(".")
	if err != nil {
		return fmt.Errorf("open directory for sync: %w", err)
	}
	defer directory.Close()
	if err := directory.Sync(); err != nil {
		return fmt.Errorf("sync containing directory: %w", err)
	}
	return nil
}

func writeAll(file *os.File, body []byte) error {
	for len(body) > 0 {
		written, err := file.Write(body)
		if err != nil {
			return fmt.Errorf("write temporary file: %w", err)
		}
		if written == 0 {
			return errors.New("zero-byte temporary file write")
		}
		body = body[written:]
	}
	return nil
}

func validateName(name string) error {
	if name == "" || name == "." || name == ".." || filepath.Base(name) != name || !fs.ValidPath(name) {
		return errors.New("file name must be one relative path component")
	}
	return nil
}
