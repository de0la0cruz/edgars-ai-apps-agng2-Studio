package processprobe

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func validExecutableRequestJSON() string {
	return fmt.Sprintf(
		`{"schemaVersion":%q,"pid":123,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501,"expectedExecutableDevice":"1","expectedExecutableInode":"2","expectedExecutableUid":501,"expectedExecutableMode":320,"expectedExecutableLinkCount":1,"expectedExecutableBytes":4096,"expectedExecutableMtimeNs":"1000000001","expectedExecutableCtimeNs":"1000000002","expectedExecutableSha256":"%s"}`,
		ExecutableRequestSchemaVersion,
		strings.Repeat("a", 64),
	)
}

func validListenerInventoryFixture() (ListenerInventoryRequest, kernelIdentity, []SocketFDObservation) {
	record := kernelIdentity{
		pid: 123, parentPID: 12, effective: 501, real: 501,
		seconds: 1_700_000_000, micros: 123_456,
	}
	identity := Identity{
		SchemaVersion:           IdentitySchemaVersion,
		Kind:                    IdentityKind,
		PID:                     record.pid,
		ParentPID:               record.parentPID,
		EffectiveUID:            record.effective,
		RealUID:                 record.real,
		StartedUnixSeconds:      record.seconds,
		StartedUnixMicroseconds: record.seconds*1_000_000 + int64(record.micros),
		ActivationAuthority:     "NONE",
		ExecutableAuthority:     "NONE_OUTER_VERIFIER_REQUIRED",
	}
	identity.IdentitySHA256 = identityDigest(identity)
	request := ListenerInventoryRequest{
		SchemaVersion:                   ListenerInventoryRequestSchemaVersion,
		Operation:                       ListenerInventoryOperation,
		ObservationInvocationSHA256:     strings.Repeat("b", 64),
		PID:                             record.pid,
		ExpectedParentPID:               record.parentPID,
		ExpectedEffectiveUID:            record.effective,
		ExpectedRealUID:                 record.real,
		ExpectedStartedUnixMicroseconds: identity.StartedUnixMicroseconds,
		ExpectedIdentitySHA256:          identity.IdentitySHA256,
	}
	sockets := []SocketFDObservation{
		{FD: 3, Family: "NON_INET", Transport: "OTHER", SocketType: "OTHER", State: "NOT_APPLICABLE", LocalAddress: "NONE"},
		{FD: 9, Family: "IPV4", Transport: "TCP", SocketType: "STREAM", State: "LISTEN", LocalAddress: "127.0.0.1", LocalPort: 27656},
		{FD: 10, Family: "IPV4", Transport: "TCP", SocketType: "STREAM", State: "LISTEN", LocalAddress: "127.0.0.1", LocalPort: 27657},
	}
	return request, record, sockets
}

func TestDecodeRequestRejectsUnknownDuplicateMissingAndTrailingFields(t *testing.T) {
	valid := `{"schemaVersion":"` + RequestSchemaVersion + `","pid":123,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501}`
	request, err := DecodeRequest(strings.NewReader(valid))
	if err != nil || request.PID != 123 || request.ExpectedParentPID != 12 {
		t.Fatalf("valid request failed: %+v %v", request, err)
	}
	invalid := []string{
		`{}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","pid":123}`,
		`{"schemaVersion":"wrong","pid":123,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","pid":0,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","pid":123,"expectedParentPid":0,"expectedEffectiveUid":501,"expectedRealUid":501}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","pid":1.5,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","pid":123,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501,"unknown":true}`,
		`{"schemaVersion":"` + RequestSchemaVersion + `","pid":123,"pid":123,"expectedParentPid":12,"expectedEffectiveUid":501,"expectedRealUid":501}`,
		valid + ` {}`,
	}
	for _, body := range invalid {
		if _, err := DecodeRequest(strings.NewReader(body)); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("request %q error=%v, want ErrInvalidRequest", body, err)
		}
	}
}

func TestDecodeProbeRequestAcceptsOnlyExactExecutableUnion(t *testing.T) {
	valid := validExecutableRequestJSON()
	decoded, err := DecodeProbeRequest(strings.NewReader(valid))
	if err != nil || decoded.Executable == nil || decoded.Identity != nil || decoded.Executable.PID != 123 {
		t.Fatalf("valid executable request failed: %+v %v", decoded, err)
	}
	invalid := []string{
		`{}`,
		strings.Replace(valid, `"expectedExecutableDevice":"1",`, "", 1),
		strings.Replace(valid, `"expectedExecutableDevice":"1"`, `"expectedExecutableDevice":"01"`, 1),
		strings.Replace(valid, `"expectedExecutableMode":320`, `"expectedExecutableMode":448`, 1),
		strings.Replace(valid, `"expectedExecutableSha256":"`, `"unknown":true,"expectedExecutableSha256":"`, 1),
		strings.Replace(valid, `"pid":123`, `"pid":123,"pid":123`, 1),
		valid + ` {}`,
	}
	for _, body := range invalid {
		if _, err := DecodeProbeRequest(strings.NewReader(body)); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("request %q error=%v, want ErrInvalidRequest", body, err)
		}
	}
	if _, err := DecodeRequest(strings.NewReader(valid)); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("legacy decoder accepted executable request: %v", err)
	}
}

func TestDecodeProbeRequestAcceptsOnlyExactListenerInventoryOperation(t *testing.T) {
	request, _, _ := validListenerInventoryFixture()
	body, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := DecodeProbeRequest(strings.NewReader(string(body)))
	if err != nil || decoded.ListenerInventory == nil || decoded.Identity != nil || decoded.Executable != nil {
		t.Fatalf("valid listener request failed: %+v %v", decoded, err)
	}
	invalid := []string{
		strings.Replace(string(body), `"operation":"LISTENER_INVENTORY"`, `"operation":"RUN_COMMAND"`, 1),
		strings.Replace(string(body), `"operation":"LISTENER_INVENTORY",`, "", 1),
		strings.Replace(string(body), `"observationInvocationSha256":"`+strings.Repeat("b", 64)+`",`, "", 1),
		strings.Replace(string(body), strings.Repeat("b", 64), strings.Repeat("B", 64), 1),
		strings.Replace(string(body), `"pid":123`, `"pid":123,"pid":123`, 1),
		strings.Replace(string(body), `"expectedIdentitySha256":"`, `"unknown":true,"expectedIdentitySha256":"`, 1),
		string(body) + ` {}`,
	}
	for _, candidate := range invalid {
		if _, err := DecodeProbeRequest(strings.NewReader(candidate)); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("request %q error=%v, want ErrInvalidRequest", candidate, err)
		}
	}
}

func TestInspectListenerInventoryRequiresStableIdentityAndTwoExactPasses(t *testing.T) {
	request, record, sockets := validListenerInventoryFixture()
	processCalls := 0
	inventoryCalls := 0
	inventory, err := inspectListenerInventoryWith(request, listenerInventoryProbeDependencies{
		inspectProcess: func(pid int32) (kernelIdentity, error) {
			processCalls++
			if pid != request.PID {
				t.Fatalf("pid=%d, want %d", pid, request.PID)
			}
			return record, nil
		},
		inspectInventory: func(pid int32) (kernelSocketInventory, error) {
			inventoryCalls++
			return kernelSocketInventory{sockets: append([]SocketFDObservation(nil), sockets...)}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if processCalls != 3 || inventoryCalls != 2 || inventory.StablePasses != 2 || inventory.SocketFDCount != 3 || inventory.ProcessIdentitySHA256 != request.ExpectedIdentitySHA256 || inventory.ObservationInvocationSHA256 != request.ObservationInvocationSHA256 {
		t.Fatalf("unexpected bounded observation: processCalls=%d inventoryCalls=%d inventory=%+v", processCalls, inventoryCalls, inventory)
	}
	body, err := MarshalListenerInventory(inventory)
	if err != nil || !json.Valid(body) || len(body) > listenerInventoryReceiptMaxBytes || strings.Contains(string(body), "0x") {
		t.Fatalf("invalid pointer-free receipt: bytes=%d err=%v body=%s", len(body), err, body)
	}
	mutated := inventory
	mutated.SocketFDs = append([]SocketFDObservation(nil), inventory.SocketFDs...)
	mutated.SocketFDs[1].LocalPort++
	if _, err := MarshalListenerInventory(mutated); !errors.Is(err, ErrListenerInventoryInvalid) {
		t.Fatalf("mutated receipt error=%v, want ErrListenerInventoryInvalid", err)
	}
	mutated = inventory
	mutated.ObservationInvocationSHA256 = strings.Repeat("c", 64)
	if _, err := MarshalListenerInventory(mutated); !errors.Is(err, ErrListenerInventoryInvalid) {
		t.Fatalf("mutated invocation error=%v, want ErrListenerInventoryInvalid", err)
	}
}

func TestInspectListenerInventoryRejectsSubstitutedIdentityAndUnstablePass(t *testing.T) {
	request, record, sockets := validListenerInventoryFixture()
	identityCalls := 0
	_, err := inspectListenerInventoryWith(request, listenerInventoryProbeDependencies{
		inspectProcess: func(_ int32) (kernelIdentity, error) {
			identityCalls++
			observed := record
			if identityCalls == 2 {
				observed.micros++
			}
			return observed, nil
		},
		inspectInventory: func(_ int32) (kernelSocketInventory, error) {
			return kernelSocketInventory{sockets: append([]SocketFDObservation(nil), sockets...)}, nil
		},
	})
	if !errors.Is(err, ErrIdentityMismatch) {
		t.Fatalf("substituted identity error=%v, want ErrIdentityMismatch", err)
	}

	inventoryCalls := 0
	_, err = inspectListenerInventoryWith(request, listenerInventoryProbeDependencies{
		inspectProcess: func(_ int32) (kernelIdentity, error) { return record, nil },
		inspectInventory: func(_ int32) (kernelSocketInventory, error) {
			inventoryCalls++
			observed := append([]SocketFDObservation(nil), sockets...)
			if inventoryCalls == 2 {
				observed[1].LocalPort++
			}
			return kernelSocketInventory{sockets: observed}, nil
		},
	})
	if !errors.Is(err, ErrListenerInventoryUnstable) {
		t.Fatalf("changed pass error=%v, want ErrListenerInventoryUnstable", err)
	}
}

func TestInspectListenerInventoryRejectsFixedBoundOverflow(t *testing.T) {
	request, record, socketTemplate := validListenerInventoryFixture()
	sockets := make([]SocketFDObservation, listenerInventoryMaxSocketFDs+1)
	for index := range sockets {
		sockets[index] = socketTemplate[0]
		sockets[index].FD = int32(index)
	}
	_, err := inspectListenerInventoryWith(request, listenerInventoryProbeDependencies{
		inspectProcess: func(_ int32) (kernelIdentity, error) { return record, nil },
		inspectInventory: func(_ int32) (kernelSocketInventory, error) {
			return kernelSocketInventory{sockets: sockets}, nil
		},
	})
	if !errors.Is(err, ErrListenerInventoryBounds) {
		t.Fatalf("overflow error=%v, want ErrListenerInventoryBounds", err)
	}
}

func TestMarshalIdentityRejectsMutationAndRemainsBounded(t *testing.T) {
	identity := Identity{
		SchemaVersion:           IdentitySchemaVersion,
		Kind:                    IdentityKind,
		PID:                     12,
		ParentPID:               1,
		EffectiveUID:            501,
		RealUID:                 501,
		StartedUnixSeconds:      100,
		StartedUnixMicroseconds: 100_000_123,
		ActivationAuthority:     "NONE",
		ExecutableAuthority:     "NONE_OUTER_VERIFIER_REQUIRED",
	}
	identity.IdentitySHA256 = identityDigest(identity)
	body, err := MarshalIdentity(identity)
	if err != nil || !json.Valid(body) || len(body) > receiptMaxBytes {
		t.Fatalf("valid identity failed: %v", err)
	}
	identity.ParentPID++
	if _, err := MarshalIdentity(identity); !errors.Is(err, ErrInvalidIdentity) {
		t.Fatalf("mutated identity error=%v, want ErrInvalidIdentity", err)
	}
}

func TestMarshalExecutableIdentityRejectsMutationAndRemainsBounded(t *testing.T) {
	identity := ExecutableIdentity{
		SchemaVersion:           ExecutableIdentitySchemaVersion,
		Kind:                    ExecutableIdentityKind,
		PID:                     12,
		ParentPID:               1,
		EffectiveUID:            501,
		RealUID:                 501,
		StartedUnixSeconds:      100,
		StartedUnixMicroseconds: 100_000_123,
		ExecutableDevice:        "1",
		ExecutableInode:         "2",
		ExecutableUID:           501,
		ExecutableMode:          0o500,
		ExecutableLinkCount:     1,
		ExecutableBytes:         4096,
		ExecutableMtimeNS:       "1000000001",
		ExecutableCtimeNS:       "1000000002",
		ExecutableSHA256:        strings.Repeat("a", 64),
		ActivationAuthority:     "NONE",
		ExecutableAuthority:     "EXACT_PROCESS_VNODE_BYTES_MATCH_EXPECTED_NONAUTHORIZING",
	}
	identity.IdentitySHA256 = executableIdentityDigest(identity)
	body, err := MarshalExecutableIdentity(identity)
	if err != nil || !json.Valid(body) || len(body) > receiptMaxBytes {
		t.Fatalf("valid executable identity failed: %v", err)
	}
	identity.ExecutableInode = "3"
	if _, err := MarshalExecutableIdentity(identity); !errors.Is(err, ErrInvalidIdentity) {
		t.Fatalf("mutated executable identity error=%v, want ErrInvalidIdentity", err)
	}
}

func TestInspectRejectsInvalidPIDBeforePlatformProbe(t *testing.T) {
	if _, err := Inspect(Request{SchemaVersion: RequestSchemaVersion}); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("error=%v, want ErrInvalidRequest", err)
	}
}
