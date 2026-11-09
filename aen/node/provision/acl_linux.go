//go:build linux

package provision

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

func validateNoExtendedACL(file *os.File) error {
	if file == nil {
		return ErrUnsafeRoot
	}
	for _, attribute := range []string{"system.posix_acl_access", "system.posix_acl_default"} {
		size, err := unix.Fgetxattr(int(file.Fd()), attribute, nil)
		if errors.Is(err, unix.ENODATA) {
			continue
		}
		if err != nil || size >= 0 {
			return ErrUnsafeRoot
		}
	}
	return nil
}
