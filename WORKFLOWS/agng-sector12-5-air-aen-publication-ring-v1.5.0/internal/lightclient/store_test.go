package lightclient

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStoreNamespaceBindsChainAndGenesis(t *testing.T) {
	first := StoreNamespace("chain-a", strings.Repeat("a", 64))
	if first == StoreNamespace("chain-b", strings.Repeat("a", 64)) || first == StoreNamespace("chain-a", strings.Repeat("b", 64)) {
		t.Fatal("store namespace did not bind both chain and genesis")
	}
}

func TestDiskStoreRejectsTamperedIdentity(t *testing.T) {
	root := t.TempDir()
	genesis := strings.Repeat("a", 64)
	handle, err := OpenDiskStore(root, "chain-a", genesis)
	if err != nil {
		t.Fatal(err)
	}
	if err := handle.Close(); err != nil {
		t.Fatal(err)
	}
	identity := filepath.Join(root, StoreNamespace("chain-a", genesis), "identity.json")
	if err := os.WriteFile(identity, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenDiskStore(root, "chain-a", genesis); err == nil || !strings.Contains(err.Error(), "identity mismatch") {
		t.Fatalf("tampered identity accepted: %v", err)
	}
}
