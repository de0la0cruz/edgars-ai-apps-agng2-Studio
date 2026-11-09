//go:build !darwin && !linux

package aennode

func operatorPeerEUIDMatches(int) bool {
	return false
}
