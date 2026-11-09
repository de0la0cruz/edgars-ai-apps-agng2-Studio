// Command aend starts the CometBFT-only D1A bootstrap exclusively through the
// fixed inherited operator protocol. It accepts no runtime authority from argv
// or the environment and fails closed when either inherited channel is absent.
package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"

	aennode "github.com/de0la0cruz/agng-corpus-architect/aen/node"
)

type inheritedOperatorRunner func(context.Context) error

func commandExitCode(
	ctx context.Context,
	args []string,
	stderr io.Writer,
	runInheritedOperator inheritedOperatorRunner,
) int {
	if len(args) != 1 {
		fmt.Fprintln(stderr, "AEN_D1A_ARGUMENTS_FORBIDDEN")
		return 64
	}
	err := runInheritedOperator(ctx)
	if err != nil {
		// runInProcessNode returns this distinct exact sentinel only when the
		// authenticated FD4 lifetime is the first revocation cause for an already
		// running node. Signing/gate failures retain their separate failure errors.
		if err == aennode.ErrOperatorRequestedStop {
			return 0
		}
		fmt.Fprintln(stderr, "AEN_D1A_OPERATOR_ACTIVATION_FAILED")
		return 78
	}
	// The inherited runner has no ordinary successful return. A clean operator
	// stop is represented exclusively by the exact sentinel above, after the
	// STOPPED evidence/ACK causal edge has completed. A nil return therefore
	// cannot authorize process success.
	fmt.Fprintln(stderr, "AEN_D1A_OPERATOR_ACTIVATION_FAILED")
	return 78
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	os.Exit(commandExitCode(ctx, os.Args, os.Stderr, aennode.RunFromInheritedOperator))
}
