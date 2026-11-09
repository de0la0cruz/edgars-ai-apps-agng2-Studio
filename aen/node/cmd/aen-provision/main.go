// Command aen-provision creates one fresh, non-activating D1A runtime root.
// The private root path is accepted only through bounded stdin JSON and is
// never echoed. Success emits one public receipt; failure emits one fixed code.
package main

import (
	"fmt"
	"os"

	"github.com/de0la0cruz/agng-corpus-architect/aen/node/provision"
)

func main() {
	if len(os.Args) != 1 {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROVISION_ARGUMENTS_FORBIDDEN")
		os.Exit(64)
	}
	request, err := provision.DecodeRequest(os.Stdin)
	if err != nil {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROVISION_REQUEST_INVALID")
		os.Exit(65)
	}
	receipt, err := provision.Provision(request)
	if err != nil {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROVISION_FAILED")
		os.Exit(73)
	}
	body, err := provision.MarshalReceipt(receipt)
	if err != nil {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROVISION_RECEIPT_FAILED")
		os.Exit(70)
	}
	body = append(body, '\n')
	if _, err := os.Stdout.Write(body); err != nil {
		fmt.Fprintln(os.Stderr, "AEN_D1A_PROVISION_RECEIPT_FAILED")
		os.Exit(74)
	}
}
