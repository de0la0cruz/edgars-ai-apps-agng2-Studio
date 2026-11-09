package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"testing"

	aennode "github.com/de0la0cruz/agng-corpus-architect/aen/node"
)

func TestCommandExitCodeAcceptsOnlyExactAuthorizedSessionClose(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name string
		err  error
		want int
	}{
		{name: "unexpected nil return", err: nil, want: 78},
		{name: "exact inherited session close", err: aennode.ErrOperatorRequestedStop, want: 0},
		{name: "signing failure", err: aennode.ErrSigningLeaseEnded, want: 78},
		{
			name: "wrapped signing failure remains fatal",
			err:  fmt.Errorf("operator response failed: %w", aennode.ErrSigningLeaseEnded),
			want: 78,
		},
		{
			name: "wrapped stop sentinel remains fatal",
			err:  fmt.Errorf("runtime failure: %w", aennode.ErrOperatorRequestedStop),
			want: 78,
		},
		{name: "activation failure", err: aennode.ErrUnsafeNodeConfig, want: 78},
		{name: "runtime cancellation", err: context.Canceled, want: 78},
		{name: "runtime failure", err: errors.New("runtime failed"), want: 78},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			var stderr bytes.Buffer
			got := commandExitCode(
				context.Background(),
				[]string{"aend"},
				&stderr,
				func(context.Context) error { return test.err },
			)
			if got != test.want {
				t.Fatalf("exit code = %d, want %d", got, test.want)
			}
			if test.want == 0 && stderr.Len() != 0 {
				t.Fatalf("clean close wrote stderr: %q", stderr.String())
			}
			if test.want == 78 && stderr.String() != "AEN_D1A_OPERATOR_ACTIVATION_FAILED\n" {
				t.Fatalf("failure stderr = %q", stderr.String())
			}
		})
	}
}

func TestCommandExitCodeRejectsArgumentsBeforeRunner(t *testing.T) {
	t.Parallel()
	called := false
	var stderr bytes.Buffer
	got := commandExitCode(
		context.Background(),
		[]string{"aend", "forbidden"},
		&stderr,
		func(context.Context) error {
			called = true
			return nil
		},
	)
	if got != 64 {
		t.Fatalf("exit code = %d, want 64", got)
	}
	if called {
		t.Fatal("operator runner was called for forbidden argv")
	}
	if stderr.String() != "AEN_D1A_ARGUMENTS_FORBIDDEN\n" {
		t.Fatalf("stderr = %q", stderr.String())
	}
}
