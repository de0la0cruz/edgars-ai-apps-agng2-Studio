//go:build darwin

package aennode

import (
	"os"

	"golang.org/x/sys/unix"
)

func operatorPeerEUIDMatches(fd int) bool {
	credential, err := unix.GetsockoptXucred(fd, unix.SOL_LOCAL, unix.LOCAL_PEERCRED)
	return err == nil && credential.Uid == uint32(os.Geteuid())
}
