//go:build linux

package provision

import (
	"os"

	"golang.org/x/sys/unix"
)

func installNoReplace(parent *os.Root, source string, destination string) error {
	directory, err := parent.Open(".")
	if err != nil {
		return err
	}
	defer directory.Close()
	return unix.Renameat2(int(directory.Fd()), source, int(directory.Fd()), destination, unix.RENAME_NOREPLACE)
}
