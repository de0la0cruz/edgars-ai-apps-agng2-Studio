//go:build linux

package aennode

import (
	"os"

	"golang.org/x/sys/unix"
)

func operatorPeerEUIDMatches(fd int) bool {
	credential, err := unix.GetsockoptUcred(fd, unix.SOL_SOCKET, unix.SO_PEERCRED)
	return err == nil && credential.Uid == uint32(os.Geteuid())
}
