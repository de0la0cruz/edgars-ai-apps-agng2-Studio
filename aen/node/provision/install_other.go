//go:build !darwin && !linux

package provision

import (
	"errors"
	"os"
)

func installNoReplace(_ *os.Root, _ string, _ string) error {
	return errors.New("atomic no-replace directory publication is unsupported")
}
