package lightclient

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	dbm "github.com/cometbft/cometbft-db"
	"github.com/cometbft/cometbft/light/store"
	dbstore "github.com/cometbft/cometbft/light/store/db"
)

type StoreIdentity struct {
	Schema        string `json:"schema"`
	ChainID       string `json:"chainId"`
	GenesisSHA256 string `json:"genesisSha256"`
	Namespace     string `json:"namespace"`
}

type StoreHandle struct {
	Store store.Store
	DB    dbm.DB
}

func StoreNamespace(chainID, genesisSHA256 string) string {
	digest := sha256.Sum256([]byte(chainID + "\x00" + genesisSHA256))
	return "agng-lc-" + hex.EncodeToString(digest[:16])
}

func NewMemoryStore(chainID, genesisSHA256 string) store.Store {
	namespace := StoreNamespace(chainID, genesisSHA256)
	return dbstore.New(dbm.NewMemDB(), namespace)
}

func OpenDiskStore(root, chainID, genesisSHA256 string) (*StoreHandle, error) {
	if !filepath.IsAbs(root) {
		return nil, errors.New("trusted store root must be absolute")
	}
	namespace := StoreNamespace(chainID, genesisSHA256)
	directory := filepath.Join(root, namespace)
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return nil, err
	}
	if err := os.Chmod(directory, 0o700); err != nil {
		return nil, err
	}
	identity := StoreIdentity{Schema: "agng.sector12.5.light-client-store.v1", ChainID: chainID, GenesisSHA256: genesisSHA256, Namespace: namespace}
	identityBytes, err := json.Marshal(identity)
	if err != nil {
		return nil, err
	}
	identityBytes = append(identityBytes, '\n')
	identityPath := filepath.Join(directory, "identity.json")
	file, err := os.OpenFile(identityPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err == nil {
		if _, writeErr := file.Write(identityBytes); writeErr != nil {
			file.Close()
			return nil, writeErr
		}
		if closeErr := file.Close(); closeErr != nil {
			return nil, closeErr
		}
	} else if errors.Is(err, os.ErrExist) {
		existing, readErr := os.ReadFile(identityPath)
		if readErr != nil {
			return nil, readErr
		}
		if string(existing) != string(identityBytes) {
			return nil, errors.New("trusted store identity mismatch")
		}
	} else {
		return nil, err
	}
	database, err := dbm.NewDB("light-blocks", dbm.GoLevelDBBackend, directory)
	if err != nil {
		return nil, fmt.Errorf("open trusted store: %w", err)
	}
	return &StoreHandle{Store: dbstore.New(database, namespace), DB: database}, nil
}

func (h *StoreHandle) Close() error {
	if h == nil || h.DB == nil {
		return nil
	}
	return h.DB.Close()
}
