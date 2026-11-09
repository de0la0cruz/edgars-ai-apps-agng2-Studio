package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"

	agnglight "github.com/de0la0cruz/agng-corpus-architect/sector12-5-light-client/internal/lightclient"
)

func main() {
	if len(os.Args) != 4 || os.Args[1] != "verify" {
		fmt.Fprintln(os.Stderr, "usage: agng-complete-light-client verify POLICY.json REQUEST.json")
		os.Exit(2)
	}
	policyBytes, err := os.ReadFile(os.Args[2])
	if err != nil {
		fatal(err)
	}
	policy, err := agnglight.DecodeStrict[agnglight.Policy](bytes.NewReader(policyBytes))
	if err != nil {
		fatal(err)
	}
	requestFile, err := os.Open(os.Args[3])
	if err != nil {
		fatal(err)
	}
	defer requestFile.Close()
	request, err := agnglight.DecodeStrict[agnglight.VerifyRequest](requestFile)
	if err != nil {
		fatal(err)
	}
	digest := sha256.Sum256(policyBytes)
	policySHA256 := hex.EncodeToString(digest[:])
	if _, _, err := agnglight.ValidateRequest(policy, request, policySHA256); err != nil {
		fatal(err)
	}
	handle, err := agnglight.OpenDiskStore(request.StoreDirectory, request.Chain.ChainID, request.Chain.GenesisSHA256)
	if err != nil {
		fatal(err)
	}
	defer handle.Close()
	result, verifyErr := agnglight.Verify(context.Background(), policy, request, policySHA256, agnglight.Dependencies{Factory: agnglight.HTTPProviderFactory, Store: handle.Store})
	encoded, marshalErr := json.MarshalIndent(result, "", "  ")
	if marshalErr != nil {
		fatal(marshalErr)
	}
	fmt.Printf("%s\n", encoded)
	if verifyErr != nil {
		fmt.Fprintln(os.Stderr, verifyErr)
		os.Exit(1)
	}
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
