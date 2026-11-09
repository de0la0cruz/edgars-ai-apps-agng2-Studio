//go:build darwin

package provision

import (
	"crypto/rand"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestProvisionRejectsNontrivialDarwinParentACL(t *testing.T) {
	parent := privateTestParent(t)
	if err := exec.Command("/bin/chmod", "+a", "everyone allow read", parent).Run(); err != nil {
		t.Fatal("could not install the hostile ACL fixture")
	}
	t.Cleanup(func() {
		_ = exec.Command("/bin/chmod", "-N", parent).Run()
	})
	if _, err := Provision(validRequest(filepath.Join(parent, "acl-rejected"))); !errors.Is(err, ErrUnsafeRoot) {
		t.Fatalf("ACL-bearing parent error=%v, want ErrUnsafeRoot", err)
	}
}

func TestDefaultDarwinSynchronizedBoundariesAreClosed(t *testing.T) {
	roots, err := defaultSynchronizedRoots()
	if err != nil {
		t.Fatal(err)
	}
	requiredSuffixes := []string{
		filepath.Join("Library", "Mobile Documents"),
		filepath.Join("Library", "CloudStorage"),
		"Desktop",
		"Documents",
		"Dropbox",
	}
	for _, suffix := range requiredSuffixes {
		found := false
		for _, root := range roots {
			if strings.HasSuffix(root, string(filepath.Separator)+suffix) {
				found = true
				break
			}
		}
		if !found {
			t.Fatal("a required synchronized-storage boundary is absent")
		}
	}
}

func TestProvisionRecoveryRejectsACLSubstitutionBeforeAndAfterPublication(t *testing.T) {
	t.Run("staged private file", func(t *testing.T) {
		parent := privateTestParent(t)
		root := filepath.Join(parent, "staged-acl")
		request := validRequest(root)
		if _, err := provisionWithCrashPoint(request, rand.Reader, crashAfterCompleteStaging); !errors.Is(err, errInjectedProvisionCrash) {
			t.Fatal("could not create the staged crash fixture")
		}
		claimBody, err := os.ReadFile(filepath.Join(parent, provisionClaimName(filepath.Base(root))))
		if err != nil {
			t.Fatal(err)
		}
		claim, err := decodeProvisionClaim(claimBody)
		clear(claimBody)
		if err != nil {
			t.Fatal(err)
		}
		keyPath := filepath.Join(parent, claim.StagingName, "config", "node_key.json")
		if err := exec.Command("/bin/chmod", "+a", "everyone allow read", keyPath).Run(); err != nil {
			t.Fatal("could not install the staged ACL fixture")
		}
		if _, err := Provision(request); !errors.Is(err, ErrRecoveryNeeded) {
			t.Fatalf("staged ACL error=%v, want ErrRecoveryNeeded", err)
		}
	})

	t.Run("published private file", func(t *testing.T) {
		parent := privateTestParent(t)
		root := filepath.Join(parent, "published-acl")
		request := validRequest(root)
		if _, err := Provision(request); err != nil {
			t.Fatal(err)
		}
		keyPath := filepath.Join(root, "config", "node_key.json")
		if err := exec.Command("/bin/chmod", "+a", "everyone allow read", keyPath).Run(); err != nil {
			t.Fatal("could not install the published ACL fixture")
		}
		if _, err := Provision(request); !errors.Is(err, ErrRecoveryNeeded) {
			t.Fatalf("published ACL error=%v, want ErrRecoveryNeeded", err)
		}
	})
}
