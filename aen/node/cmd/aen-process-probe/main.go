// Command aen-process-probe emits one bounded Darwin kernel process receipt.
// The fixed operation and target PID arrive through strict stdin JSON, never argv.
package main

import (
	"errors"
	"fmt"
	"os"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/processprobe"
)

func failureStatus(err error) string {
	switch {
	case errors.Is(err, processprobe.ErrProcessNotFound):
		return "AEN_D1A_PROCESS_PROBE_PROCESS_NOT_FOUND"
	case errors.Is(err, processprobe.ErrIdentityMismatch):
		return "AEN_D1A_PROCESS_PROBE_PROCESS_IDENTITY_MISMATCH"
	case errors.Is(err, processprobe.ErrExecutableMismatch):
		return "AEN_D1A_PROCESS_PROBE_EXECUTABLE_MISMATCH"
	case errors.Is(err, processprobe.ErrListenerInventoryUnstable):
		return "AEN_D1A_PROCESS_PROBE_LISTENER_INVENTORY_UNSTABLE"
	case errors.Is(err, processprobe.ErrListenerInventoryBounds):
		return "AEN_D1A_PROCESS_PROBE_LISTENER_INVENTORY_BOUNDS"
	case errors.Is(err, processprobe.ErrListenerInventoryInvalid):
		return "AEN_D1A_PROCESS_PROBE_LISTENER_INVENTORY_INVALID"
	case errors.Is(err, processprobe.ErrInvalidIdentity):
		return "AEN_D1A_PROCESS_PROBE_IDENTITY_INVALID"
	default:
		return "AEN_D1A_PROCESS_PROBE_FAILED"
	}
}

func main() {
	if len(os.Args) != 1 {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROCESS_PROBE_ARGUMENTS_FORBIDDEN")
		os.Exit(64)
	}
	request, err := processprobe.DecodeProbeRequest(os.Stdin)
	if err != nil {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROCESS_PROBE_REQUEST_INVALID")
		os.Exit(65)
	}
	var body []byte
	if request.Identity != nil && request.Executable == nil && request.ListenerInventory == nil {
		identity, inspectErr := processprobe.Inspect(*request.Identity)
		if inspectErr == nil {
			body, err = processprobe.MarshalIdentity(identity)
		} else {
			err = inspectErr
		}
	} else if request.Executable != nil && request.Identity == nil && request.ListenerInventory == nil {
		identity, inspectErr := processprobe.InspectExecutable(*request.Executable)
		if inspectErr == nil {
			body, err = processprobe.MarshalExecutableIdentity(identity)
		} else {
			err = inspectErr
		}
	} else if request.ListenerInventory != nil && request.Identity == nil && request.Executable == nil {
		inventory, inspectErr := processprobe.InspectListenerInventory(*request.ListenerInventory)
		if inspectErr == nil {
			body, err = processprobe.MarshalListenerInventory(inventory)
		} else {
			err = inspectErr
		}
	} else {
		err = processprobe.ErrInvalidRequest
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, failureStatus(err))
		os.Exit(69)
	}
	body = append(body, '\n')
	if _, err := os.Stdout.Write(body); err != nil {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROCESS_PROBE_RECEIPT_FAILED")
		os.Exit(74)
	}
}
