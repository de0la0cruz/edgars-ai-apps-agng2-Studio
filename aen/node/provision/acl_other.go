//go:build !darwin && !linux

package provision

import "os"

func validateNoExtendedACL(_ *os.File) error {
	return ErrUnsafeRoot
}
