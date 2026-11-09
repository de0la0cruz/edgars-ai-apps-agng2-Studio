// Package processprobe returns a bounded Darwin kernel process identity whose
// start time has microsecond resolution. It is an identity primitive for the
// operator; it does not grant activation or inspect private runtime state.
package processprobe

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/netip"
	"reflect"
	"sort"
	"strconv"
	"strings"
)

const (
	requestMaxBytes                  = 2 << 10
	receiptMaxBytes                  = 4 << 10
	listenerInventoryReceiptMaxBytes = 16 << 10
	listenerInventoryMaxSocketFDs    = 64

	RequestSchemaVersion  = "agng-aen-d1a-process-probe-request-v2"
	IdentitySchemaVersion = "agng-aen-d1a-darwin-process-identity-v2"
	IdentityKind          = "agng.aen.d1a.darwin-process-identity.v2"
	identityDomain        = "agng/aen/d1a/darwin-process-identity/v2"

	ExecutableRequestSchemaVersion  = "agng-aen-d1a-process-executable-probe-request-v1"
	ExecutableIdentitySchemaVersion = "agng-aen-d1a-darwin-process-executable-identity-v1"
	ExecutableIdentityKind          = "agng.aen.d1a.darwin-process-executable-identity.v1"
	executableIdentityDomain        = "agng/aen/d1a/darwin-process-executable-identity/v1"

	ListenerInventoryRequestSchemaVersion = "agng-aen-d1a-listener-inventory-probe-request-v2"
	ListenerInventoryOperation            = "LISTENER_INVENTORY"
	ListenerInventorySchemaVersion        = "agng-aen-d1a-darwin-listener-inventory-v2"
	ListenerInventoryKind                 = "agng.aen.d1a.darwin-listener-inventory.v2"
	listenerInventoryDomain               = "agng/aen/d1a/darwin-listener-inventory/v2"
	listenerObservationAuthority          = "TWO_STABLE_KERNEL_PASSES_BRACKETED_BY_EXACT_PROCESS_IDENTITY_NONAUTHORIZING"
)

var (
	ErrInvalidRequest            = errors.New("invalid AEN D1A process-probe request")
	ErrProcessNotFound           = errors.New("AEN D1A process not found")
	ErrUnsupportedPlatform       = errors.New("AEN D1A process probe unsupported on this platform")
	ErrInvalidIdentity           = errors.New("invalid AEN D1A process identity")
	ErrIdentityMismatch          = errors.New("AEN D1A process identity differs from the expected supervisor boundary")
	ErrExecutableMismatch        = errors.New("AEN D1A process executable differs from the retained supervisor vnode")
	ErrListenerInventoryInvalid  = errors.New("invalid AEN D1A Darwin listener inventory")
	ErrListenerInventoryUnstable = errors.New("AEN D1A Darwin listener inventory changed between bounded passes")
	ErrListenerInventoryBounds   = errors.New("AEN D1A Darwin listener inventory exceeded fixed bounds")
)

// Request is a closed stdin contract; pid is never accepted through argv.
type Request struct {
	SchemaVersion        string `json:"schemaVersion"`
	PID                  int32  `json:"pid"`
	ExpectedParentPID    int32  `json:"expectedParentPid"`
	ExpectedEffectiveUID uint32 `json:"expectedEffectiveUid"`
	ExpectedRealUID      uint32 `json:"expectedRealUid"`
}

// Identity is intentionally path-free. PID plus the kernel's microsecond start
// timestamp prevents the one-second identity ambiguity of ps lstart.
type Identity struct {
	SchemaVersion           string `json:"schemaVersion"`
	Kind                    string `json:"kind"`
	PID                     int32  `json:"pid"`
	ParentPID               int32  `json:"parentPid"`
	EffectiveUID            uint32 `json:"effectiveUid"`
	RealUID                 uint32 `json:"realUid"`
	StartedUnixSeconds      int64  `json:"startedUnixSeconds"`
	StartedUnixMicroseconds int64  `json:"startedUnixMicroseconds"`
	IdentitySHA256          string `json:"identitySha256"`
	ActivationAuthority     string `json:"activationAuthority"`
	ExecutableAuthority     string `json:"executableAuthority"`
}

// ExecutableRequest asks the trusted Darwin probe to bind one exact process to
// the executable vnode and bytes retained by its parent supervisor. Values
// wider than JavaScript's safe integer range use canonical decimal strings.
type ExecutableRequest struct {
	SchemaVersion               string `json:"schemaVersion"`
	PID                         int32  `json:"pid"`
	ExpectedParentPID           int32  `json:"expectedParentPid"`
	ExpectedEffectiveUID        uint32 `json:"expectedEffectiveUid"`
	ExpectedRealUID             uint32 `json:"expectedRealUid"`
	ExpectedExecutableDevice    string `json:"expectedExecutableDevice"`
	ExpectedExecutableInode     string `json:"expectedExecutableInode"`
	ExpectedExecutableUID       uint32 `json:"expectedExecutableUid"`
	ExpectedExecutableMode      uint32 `json:"expectedExecutableMode"`
	ExpectedExecutableLinkCount uint64 `json:"expectedExecutableLinkCount"`
	ExpectedExecutableBytes     uint64 `json:"expectedExecutableBytes"`
	ExpectedExecutableMtimeNS   string `json:"expectedExecutableMtimeNs"`
	ExpectedExecutableCtimeNS   string `json:"expectedExecutableCtimeNs"`
	ExpectedExecutableSHA256    string `json:"expectedExecutableSha256"`
}

// ExecutableIdentity is path-free. It proves that one kinfo_proc identity's
// proc_pidpath resolved to the exact stable vnode and bytes supplied by the
// parent request. It remains nonauthorizing until the outer supervisor matches
// it to its retained descriptor and then consumes the activation nonce.
type ExecutableIdentity struct {
	SchemaVersion           string `json:"schemaVersion"`
	Kind                    string `json:"kind"`
	PID                     int32  `json:"pid"`
	ParentPID               int32  `json:"parentPid"`
	EffectiveUID            uint32 `json:"effectiveUid"`
	RealUID                 uint32 `json:"realUid"`
	StartedUnixSeconds      int64  `json:"startedUnixSeconds"`
	StartedUnixMicroseconds int64  `json:"startedUnixMicroseconds"`
	ExecutableDevice        string `json:"executableDevice"`
	ExecutableInode         string `json:"executableInode"`
	ExecutableUID           uint32 `json:"executableUid"`
	ExecutableMode          uint32 `json:"executableMode"`
	ExecutableLinkCount     uint64 `json:"executableLinkCount"`
	ExecutableBytes         uint64 `json:"executableBytes"`
	ExecutableMtimeNS       string `json:"executableMtimeNs"`
	ExecutableCtimeNS       string `json:"executableCtimeNs"`
	ExecutableSHA256        string `json:"executableSha256"`
	IdentitySHA256          string `json:"identitySha256"`
	ActivationAuthority     string `json:"activationAuthority"`
	ExecutableAuthority     string `json:"executableAuthority"`
}

// ListenerInventoryRequest binds a listener observation to one exact process
// identity already known by the supervisor. The operation is fixed and no
// command, path, port, route, or output selector is caller supplied.
type ListenerInventoryRequest struct {
	SchemaVersion                   string `json:"schemaVersion"`
	Operation                       string `json:"operation"`
	ObservationInvocationSHA256     string `json:"observationInvocationSha256"`
	PID                             int32  `json:"pid"`
	ExpectedParentPID               int32  `json:"expectedParentPid"`
	ExpectedEffectiveUID            uint32 `json:"expectedEffectiveUid"`
	ExpectedRealUID                 uint32 `json:"expectedRealUid"`
	ExpectedStartedUnixMicroseconds int64  `json:"expectedStartedUnixMicroseconds"`
	ExpectedIdentitySHA256          string `json:"expectedIdentitySha256"`
}

// SocketFDObservation is a pointer-free projection of one socket descriptor.
// Non-internet sockets retain only their descriptor and closed classifications.
type SocketFDObservation struct {
	FD           int32  `json:"fd"`
	Family       string `json:"family"`
	Transport    string `json:"transport"`
	SocketType   string `json:"socketType"`
	State        string `json:"state"`
	LocalAddress string `json:"localAddress"`
	LocalPort    uint16 `json:"localPort"`
}

// ListenerInventory is a nonauthorizing receipt. It records every socket FD
// while exposing no kernel pointer, filesystem path, or caller-selected probe.
type ListenerInventory struct {
	SchemaVersion               string                `json:"schemaVersion"`
	Kind                        string                `json:"kind"`
	Operation                   string                `json:"operation"`
	ObservationInvocationSHA256 string                `json:"observationInvocationSha256"`
	PID                         int32                 `json:"pid"`
	ParentPID                   int32                 `json:"parentPid"`
	EffectiveUID                uint32                `json:"effectiveUid"`
	RealUID                     uint32                `json:"realUid"`
	StartedUnixSeconds          int64                 `json:"startedUnixSeconds"`
	StartedUnixMicroseconds     int64                 `json:"startedUnixMicroseconds"`
	ProcessIdentitySHA256       string                `json:"processIdentitySha256"`
	StablePasses                uint32                `json:"stablePasses"`
	SocketFDCount               uint32                `json:"socketFdCount"`
	SocketFDs                   []SocketFDObservation `json:"socketFds"`
	InventorySHA256             string                `json:"inventorySha256"`
	ActivationAuthority         string                `json:"activationAuthority"`
	ObservationAuthority        string                `json:"observationAuthority"`
}

// DecodedRequest is a closed discriminated union. Exactly one field is set.
type DecodedRequest struct {
	Identity          *Request
	Executable        *ExecutableRequest
	ListenerInventory *ListenerInventoryRequest
}

type kernelIdentity struct {
	pid       int32
	parentPID int32
	effective uint32
	real      uint32
	seconds   int64
	micros    int32
}

type kernelExecutableIdentity struct {
	device    uint64
	inode     uint64
	uid       uint32
	mode      uint32
	linkCount uint64
	bytes     uint64
	mtimeNS   int64
	ctimeNS   int64
	sha256    string
}

type kernelSocketInventory struct {
	sockets []SocketFDObservation
}

var identityRequestFields = map[string]struct{}{
	"schemaVersion": {}, "pid": {}, "expectedParentPid": {},
	"expectedEffectiveUid": {}, "expectedRealUid": {},
}

var executableRequestFields = map[string]struct{}{
	"schemaVersion": {}, "pid": {}, "expectedParentPid": {},
	"expectedEffectiveUid": {}, "expectedRealUid": {},
	"expectedExecutableDevice": {}, "expectedExecutableInode": {},
	"expectedExecutableUid": {}, "expectedExecutableMode": {},
	"expectedExecutableLinkCount": {}, "expectedExecutableBytes": {},
	"expectedExecutableMtimeNs": {}, "expectedExecutableCtimeNs": {},
	"expectedExecutableSha256": {},
}

var listenerInventoryRequestFields = map[string]struct{}{
	"schemaVersion": {}, "operation": {}, "pid": {}, "expectedParentPid": {},
	"expectedEffectiveUid": {}, "expectedRealUid": {},
	"expectedStartedUnixMicroseconds": {}, "expectedIdentitySha256": {},
	"observationInvocationSha256": {},
}

// DecodeProbeRequest reads one bounded closed request union. Duplicate,
// unknown, missing, trailing, or non-integral values fail before inspection.
func DecodeProbeRequest(reader io.Reader) (DecodedRequest, error) {
	if reader == nil {
		return DecodedRequest{}, ErrInvalidRequest
	}
	body, err := io.ReadAll(io.LimitReader(reader, requestMaxBytes+1))
	if err != nil || len(body) == 0 || len(body) > requestMaxBytes {
		return DecodedRequest{}, ErrInvalidRequest
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return DecodedRequest{}, ErrInvalidRequest
	}
	fields := make(map[string]json.RawMessage, len(listenerInventoryRequestFields))
	for decoder.More() {
		keyToken, err := decoder.Token()
		if err != nil {
			return DecodedRequest{}, ErrInvalidRequest
		}
		key, ok := keyToken.(string)
		if !ok {
			return DecodedRequest{}, ErrInvalidRequest
		}
		if _, exists := fields[key]; exists {
			return DecodedRequest{}, ErrInvalidRequest
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return DecodedRequest{}, ErrInvalidRequest
		}
		fields[key] = value
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('}') || decoder.Decode(new(any)) != io.EOF {
		return DecodedRequest{}, ErrInvalidRequest
	}
	var schemaVersion string
	if err := json.Unmarshal(fields["schemaVersion"], &schemaVersion); err != nil {
		return DecodedRequest{}, ErrInvalidRequest
	}
	allowed := identityRequestFields
	if schemaVersion == ExecutableRequestSchemaVersion {
		allowed = executableRequestFields
	} else if schemaVersion == ListenerInventoryRequestSchemaVersion {
		allowed = listenerInventoryRequestFields
	} else if schemaVersion != RequestSchemaVersion {
		return DecodedRequest{}, ErrInvalidRequest
	}
	if len(fields) != len(allowed) {
		return DecodedRequest{}, ErrInvalidRequest
	}
	for key := range fields {
		if _, ok := allowed[key]; !ok {
			return DecodedRequest{}, ErrInvalidRequest
		}
	}
	decoder = json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if schemaVersion == RequestSchemaVersion {
		var request Request
		if err := decoder.Decode(&request); err != nil || decoder.Decode(new(any)) != io.EOF || validateRequest(request) != nil {
			return DecodedRequest{}, ErrInvalidRequest
		}
		return DecodedRequest{Identity: &request}, nil
	}
	if schemaVersion == ListenerInventoryRequestSchemaVersion {
		var request ListenerInventoryRequest
		if err := decoder.Decode(&request); err != nil || decoder.Decode(new(any)) != io.EOF || validateListenerInventoryRequest(request) != nil {
			return DecodedRequest{}, ErrInvalidRequest
		}
		return DecodedRequest{ListenerInventory: &request}, nil
	}
	var request ExecutableRequest
	if err := decoder.Decode(&request); err != nil || decoder.Decode(new(any)) != io.EOF || validateExecutableRequest(request) != nil {
		return DecodedRequest{}, ErrInvalidRequest
	}
	return DecodedRequest{Executable: &request}, nil
}

// DecodeRequest preserves the path-free v2 API for continuity callers.
func DecodeRequest(reader io.Reader) (Request, error) {
	decoded, err := DecodeProbeRequest(reader)
	if err != nil || decoded.Identity == nil || decoded.Executable != nil || decoded.ListenerInventory != nil {
		return Request{}, ErrInvalidRequest
	}
	return *decoded.Identity, nil
}

// Inspect obtains one process record directly from the pinned x/sys Darwin
// sysctl binding and validates PID, parent PID, effective UID, real UID, and
// start-time identity from that single kernel snapshot.
func Inspect(request Request) (Identity, error) {
	if validateRequest(request) != nil {
		return Identity{}, ErrInvalidRequest
	}
	record, err := inspectKernelProcess(request.PID)
	if err != nil {
		return Identity{}, err
	}
	if record.pid != request.PID || record.parentPID < 0 || record.seconds <= 0 || record.micros < 0 || record.micros >= 1_000_000 || record.seconds > (math.MaxInt64-int64(record.micros))/1_000_000 {
		return Identity{}, ErrInvalidIdentity
	}
	if record.parentPID != request.ExpectedParentPID || record.effective != request.ExpectedEffectiveUID || record.real != request.ExpectedRealUID {
		return Identity{}, ErrIdentityMismatch
	}
	startedMicros := record.seconds*1_000_000 + int64(record.micros)
	identity := Identity{
		SchemaVersion:           IdentitySchemaVersion,
		Kind:                    IdentityKind,
		PID:                     record.pid,
		ParentPID:               record.parentPID,
		EffectiveUID:            record.effective,
		RealUID:                 record.real,
		StartedUnixSeconds:      record.seconds,
		StartedUnixMicroseconds: startedMicros,
		ActivationAuthority:     "NONE",
		ExecutableAuthority:     "NONE_OUTER_VERIFIER_REQUIRED",
	}
	identity.IdentitySHA256 = identityDigest(identity)
	if err := validateIdentity(identity); err != nil {
		return Identity{}, err
	}
	return identity, nil
}

// InspectExecutable binds the same kernel process snapshot to proc_pidpath and
// a stable, owner-scoped executable vnode/byte identity. It does not grant
// activation authority and is meaningful only when the outer supervisor also
// retains and compares the expected open descriptor.
func InspectExecutable(request ExecutableRequest) (ExecutableIdentity, error) {
	if validateExecutableRequest(request) != nil {
		return ExecutableIdentity{}, ErrInvalidRequest
	}
	record, err := inspectKernelProcess(request.PID)
	if err != nil {
		return ExecutableIdentity{}, err
	}
	if record.pid != request.PID || record.parentPID < 0 || record.seconds <= 0 || record.micros < 0 || record.micros >= 1_000_000 || record.seconds > (math.MaxInt64-int64(record.micros))/1_000_000 {
		return ExecutableIdentity{}, ErrInvalidIdentity
	}
	if record.parentPID != request.ExpectedParentPID || record.effective != request.ExpectedEffectiveUID || record.real != request.ExpectedRealUID {
		return ExecutableIdentity{}, ErrIdentityMismatch
	}
	executable, err := inspectKernelExecutable(request.PID)
	if err != nil {
		return ExecutableIdentity{}, err
	}
	recordAfter, err := inspectKernelProcess(request.PID)
	if err != nil {
		return ExecutableIdentity{}, err
	}
	if recordAfter != record {
		return ExecutableIdentity{}, ErrIdentityMismatch
	}
	if !executableMatchesRequest(executable, request) {
		return ExecutableIdentity{}, ErrExecutableMismatch
	}
	identity := ExecutableIdentity{
		SchemaVersion:           ExecutableIdentitySchemaVersion,
		Kind:                    ExecutableIdentityKind,
		PID:                     record.pid,
		ParentPID:               record.parentPID,
		EffectiveUID:            record.effective,
		RealUID:                 record.real,
		StartedUnixSeconds:      record.seconds,
		StartedUnixMicroseconds: record.seconds*1_000_000 + int64(record.micros),
		ExecutableDevice:        strconv.FormatUint(executable.device, 10),
		ExecutableInode:         strconv.FormatUint(executable.inode, 10),
		ExecutableUID:           executable.uid,
		ExecutableMode:          executable.mode,
		ExecutableLinkCount:     executable.linkCount,
		ExecutableBytes:         executable.bytes,
		ExecutableMtimeNS:       strconv.FormatInt(executable.mtimeNS, 10),
		ExecutableCtimeNS:       strconv.FormatInt(executable.ctimeNS, 10),
		ExecutableSHA256:        executable.sha256,
		ActivationAuthority:     "NONE",
		ExecutableAuthority:     "EXACT_PROCESS_VNODE_BYTES_MATCH_EXPECTED_NONAUTHORIZING",
	}
	identity.IdentitySHA256 = executableIdentityDigest(identity)
	if err := validateExecutableIdentity(identity); err != nil {
		return ExecutableIdentity{}, err
	}
	return identity, nil
}

type listenerInventoryProbeDependencies struct {
	inspectProcess   func(int32) (kernelIdentity, error)
	inspectInventory func(int32) (kernelSocketInventory, error)
}

// InspectListenerInventory enumerates every target socket FD twice through
// Darwin proc_info. Exact process identity snapshots bracket both passes and
// any identity or pointer-free projection change fails closed.
func InspectListenerInventory(request ListenerInventoryRequest) (ListenerInventory, error) {
	return inspectListenerInventoryWith(request, listenerInventoryProbeDependencies{
		inspectProcess:   inspectKernelProcess,
		inspectInventory: inspectKernelSocketInventory,
	})
}

func inspectListenerInventoryWith(request ListenerInventoryRequest, dependencies listenerInventoryProbeDependencies) (ListenerInventory, error) {
	if validateListenerInventoryRequest(request) != nil || dependencies.inspectProcess == nil || dependencies.inspectInventory == nil {
		return ListenerInventory{}, ErrInvalidRequest
	}
	pre, err := dependencies.inspectProcess(request.PID)
	if err != nil {
		return ListenerInventory{}, err
	}
	processIdentity, err := identityFromKernelRecord(pre, Request{
		SchemaVersion:        RequestSchemaVersion,
		PID:                  request.PID,
		ExpectedParentPID:    request.ExpectedParentPID,
		ExpectedEffectiveUID: request.ExpectedEffectiveUID,
		ExpectedRealUID:      request.ExpectedRealUID,
	})
	if err != nil {
		return ListenerInventory{}, err
	}
	if processIdentity.StartedUnixMicroseconds != request.ExpectedStartedUnixMicroseconds ||
		processIdentity.IdentitySHA256 != request.ExpectedIdentitySHA256 {
		return ListenerInventory{}, ErrIdentityMismatch
	}
	first, err := dependencies.inspectInventory(request.PID)
	if err != nil {
		return ListenerInventory{}, err
	}
	middle, err := dependencies.inspectProcess(request.PID)
	if err != nil {
		return ListenerInventory{}, err
	}
	if middle != pre {
		return ListenerInventory{}, ErrIdentityMismatch
	}
	second, err := dependencies.inspectInventory(request.PID)
	if err != nil {
		return ListenerInventory{}, err
	}
	post, err := dependencies.inspectProcess(request.PID)
	if err != nil {
		return ListenerInventory{}, err
	}
	if post != pre {
		return ListenerInventory{}, ErrIdentityMismatch
	}
	if len(first.sockets) > listenerInventoryMaxSocketFDs || len(second.sockets) > listenerInventoryMaxSocketFDs {
		return ListenerInventory{}, ErrListenerInventoryBounds
	}
	if err := validateSocketObservations(first.sockets); err != nil {
		return ListenerInventory{}, err
	}
	if err := validateSocketObservations(second.sockets); err != nil {
		return ListenerInventory{}, err
	}
	if !reflect.DeepEqual(first.sockets, second.sockets) {
		return ListenerInventory{}, ErrListenerInventoryUnstable
	}
	sockets := make([]SocketFDObservation, len(first.sockets))
	copy(sockets, first.sockets)
	inventory := ListenerInventory{
		SchemaVersion:               ListenerInventorySchemaVersion,
		Kind:                        ListenerInventoryKind,
		Operation:                   ListenerInventoryOperation,
		ObservationInvocationSHA256: request.ObservationInvocationSHA256,
		PID:                         processIdentity.PID,
		ParentPID:                   processIdentity.ParentPID,
		EffectiveUID:                processIdentity.EffectiveUID,
		RealUID:                     processIdentity.RealUID,
		StartedUnixSeconds:          processIdentity.StartedUnixSeconds,
		StartedUnixMicroseconds:     processIdentity.StartedUnixMicroseconds,
		ProcessIdentitySHA256:       processIdentity.IdentitySHA256,
		StablePasses:                2,
		SocketFDCount:               uint32(len(sockets)),
		SocketFDs:                   sockets,
		ActivationAuthority:         "NONE",
		ObservationAuthority:        listenerObservationAuthority,
	}
	inventory.InventorySHA256 = listenerInventoryDigest(inventory)
	if err := validateListenerInventory(inventory); err != nil {
		return ListenerInventory{}, err
	}
	return inventory, nil
}

func identityFromKernelRecord(record kernelIdentity, request Request) (Identity, error) {
	if validateRequest(request) != nil {
		return Identity{}, ErrInvalidRequest
	}
	if record.pid != request.PID || record.parentPID < 0 || record.seconds <= 0 || record.micros < 0 || record.micros >= 1_000_000 || record.seconds > (math.MaxInt64-int64(record.micros))/1_000_000 {
		return Identity{}, ErrInvalidIdentity
	}
	if record.parentPID != request.ExpectedParentPID || record.effective != request.ExpectedEffectiveUID || record.real != request.ExpectedRealUID {
		return Identity{}, ErrIdentityMismatch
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
	if err := validateIdentity(identity); err != nil {
		return Identity{}, err
	}
	return identity, nil
}

// MarshalIdentity emits a bounded canonical receipt and rechecks the identity
// digest for internal consistency. The digest is not a signature or authority.
func MarshalIdentity(identity Identity) ([]byte, error) {
	if err := validateIdentity(identity); err != nil {
		return nil, err
	}
	body, err := json.Marshal(identity)
	if err != nil || len(body) > receiptMaxBytes {
		return nil, ErrInvalidIdentity
	}
	return body, nil
}

// MarshalExecutableIdentity emits one bounded canonical nonauthorizing receipt.
func MarshalExecutableIdentity(identity ExecutableIdentity) ([]byte, error) {
	if err := validateExecutableIdentity(identity); err != nil {
		return nil, err
	}
	body, err := json.Marshal(identity)
	if err != nil || len(body) > receiptMaxBytes {
		return nil, ErrInvalidIdentity
	}
	return body, nil
}

// MarshalListenerInventory emits one bounded canonical pointer-free receipt.
func MarshalListenerInventory(inventory ListenerInventory) ([]byte, error) {
	if err := validateListenerInventory(inventory); err != nil {
		return nil, err
	}
	body, err := json.Marshal(inventory)
	if err != nil || len(body) > listenerInventoryReceiptMaxBytes {
		return nil, ErrListenerInventoryBounds
	}
	return body, nil
}

func validateIdentity(identity Identity) error {
	if identity.SchemaVersion != IdentitySchemaVersion || identity.Kind != IdentityKind || identity.PID <= 0 || identity.ParentPID < 0 || identity.StartedUnixSeconds <= 0 || identity.StartedUnixMicroseconds/1_000_000 != identity.StartedUnixSeconds || identity.StartedUnixMicroseconds%1_000_000 < 0 || identity.ActivationAuthority != "NONE" || identity.ExecutableAuthority != "NONE_OUTER_VERIFIER_REQUIRED" {
		return ErrInvalidIdentity
	}
	if len(identity.IdentitySHA256) != sha256.Size*2 || strings.ToLower(identity.IdentitySHA256) != identity.IdentitySHA256 {
		return ErrInvalidIdentity
	}
	if _, err := hex.DecodeString(identity.IdentitySHA256); err != nil || identity.IdentitySHA256 != identityDigest(identity) {
		return ErrInvalidIdentity
	}
	return nil
}

func identityDigest(identity Identity) string {
	hash := sha256.New()
	writeFramed(hash, []byte(identityDomain))
	var field [8]byte
	binary.BigEndian.PutUint32(field[:4], uint32(identity.PID))
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint32(field[:4], uint32(identity.ParentPID))
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint32(field[:4], identity.EffectiveUID)
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint32(field[:4], identity.RealUID)
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint64(field[:], uint64(identity.StartedUnixMicroseconds))
	writeFramed(hash, field[:])
	writeFramed(hash, []byte(identity.ActivationAuthority))
	writeFramed(hash, []byte(identity.ExecutableAuthority))
	return hex.EncodeToString(hash.Sum(nil))
}

func canonicalUint(value string) (uint64, bool) {
	if value == "" || value != "0" && value[0] == '0' {
		return 0, false
	}
	parsed, err := strconv.ParseUint(value, 10, 64)
	return parsed, err == nil
}

func canonicalPositiveInt64(value string) (int64, bool) {
	if value == "" || value[0] == '0' || value[0] == '-' {
		return 0, false
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	return parsed, err == nil && parsed > 0
}

func validateExecutableRequest(request ExecutableRequest) error {
	device, deviceOK := canonicalUint(request.ExpectedExecutableDevice)
	inode, inodeOK := canonicalUint(request.ExpectedExecutableInode)
	_, mtimeOK := canonicalPositiveInt64(request.ExpectedExecutableMtimeNS)
	_, ctimeOK := canonicalPositiveInt64(request.ExpectedExecutableCtimeNS)
	if request.SchemaVersion != ExecutableRequestSchemaVersion ||
		request.PID <= 0 || request.ExpectedParentPID <= 0 ||
		request.ExpectedEffectiveUID != request.ExpectedRealUID ||
		request.ExpectedExecutableUID != request.ExpectedEffectiveUID ||
		!deviceOK || device == 0 || !inodeOK || inode == 0 ||
		request.ExpectedExecutableMode != 0o500 ||
		request.ExpectedExecutableLinkCount != 1 ||
		request.ExpectedExecutableBytes == 0 || request.ExpectedExecutableBytes > 512*1024*1024 ||
		!mtimeOK || !ctimeOK ||
		len(request.ExpectedExecutableSHA256) != sha256.Size*2 ||
		strings.ToLower(request.ExpectedExecutableSHA256) != request.ExpectedExecutableSHA256 {
		return ErrInvalidRequest
	}
	if _, err := hex.DecodeString(request.ExpectedExecutableSHA256); err != nil {
		return ErrInvalidRequest
	}
	return nil
}

func executableMatchesRequest(identity kernelExecutableIdentity, request ExecutableRequest) bool {
	device, deviceOK := canonicalUint(request.ExpectedExecutableDevice)
	inode, inodeOK := canonicalUint(request.ExpectedExecutableInode)
	mtimeNS, mtimeOK := canonicalPositiveInt64(request.ExpectedExecutableMtimeNS)
	ctimeNS, ctimeOK := canonicalPositiveInt64(request.ExpectedExecutableCtimeNS)
	return deviceOK && inodeOK && mtimeOK && ctimeOK &&
		identity.device == device && identity.inode == inode &&
		identity.uid == request.ExpectedExecutableUID &&
		identity.mode == request.ExpectedExecutableMode &&
		identity.linkCount == request.ExpectedExecutableLinkCount &&
		identity.bytes == request.ExpectedExecutableBytes &&
		identity.mtimeNS == mtimeNS && identity.ctimeNS == ctimeNS &&
		identity.sha256 == request.ExpectedExecutableSHA256
}

func validateExecutableIdentity(identity ExecutableIdentity) error {
	device, deviceOK := canonicalUint(identity.ExecutableDevice)
	inode, inodeOK := canonicalUint(identity.ExecutableInode)
	_, mtimeOK := canonicalPositiveInt64(identity.ExecutableMtimeNS)
	_, ctimeOK := canonicalPositiveInt64(identity.ExecutableCtimeNS)
	if identity.SchemaVersion != ExecutableIdentitySchemaVersion ||
		identity.Kind != ExecutableIdentityKind || identity.PID <= 0 || identity.ParentPID <= 0 ||
		identity.StartedUnixSeconds <= 0 ||
		identity.StartedUnixMicroseconds/1_000_000 != identity.StartedUnixSeconds ||
		identity.StartedUnixMicroseconds%1_000_000 < 0 ||
		!deviceOK || device == 0 || !inodeOK || inode == 0 ||
		identity.ExecutableUID != identity.EffectiveUID || identity.EffectiveUID != identity.RealUID ||
		identity.ExecutableMode != 0o500 || identity.ExecutableLinkCount != 1 ||
		identity.ExecutableBytes == 0 || identity.ExecutableBytes > 512*1024*1024 ||
		!mtimeOK || !ctimeOK ||
		len(identity.ExecutableSHA256) != sha256.Size*2 ||
		strings.ToLower(identity.ExecutableSHA256) != identity.ExecutableSHA256 ||
		identity.ActivationAuthority != "NONE" ||
		identity.ExecutableAuthority != "EXACT_PROCESS_VNODE_BYTES_MATCH_EXPECTED_NONAUTHORIZING" ||
		len(identity.IdentitySHA256) != sha256.Size*2 ||
		strings.ToLower(identity.IdentitySHA256) != identity.IdentitySHA256 {
		return ErrInvalidIdentity
	}
	if _, err := hex.DecodeString(identity.ExecutableSHA256); err != nil {
		return ErrInvalidIdentity
	}
	if _, err := hex.DecodeString(identity.IdentitySHA256); err != nil || identity.IdentitySHA256 != executableIdentityDigest(identity) {
		return ErrInvalidIdentity
	}
	return nil
}

func executableIdentityDigest(identity ExecutableIdentity) string {
	hash := sha256.New()
	writeFramed(hash, []byte(executableIdentityDomain))
	var field [8]byte
	binary.BigEndian.PutUint32(field[:4], uint32(identity.PID))
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint32(field[:4], uint32(identity.ParentPID))
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint32(field[:4], identity.EffectiveUID)
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint32(field[:4], identity.RealUID)
	writeFramed(hash, field[:4])
	binary.BigEndian.PutUint64(field[:], uint64(identity.StartedUnixMicroseconds))
	writeFramed(hash, field[:])
	for _, value := range []string{
		identity.ExecutableDevice,
		identity.ExecutableInode,
		strconv.FormatUint(uint64(identity.ExecutableUID), 10),
		strconv.FormatUint(uint64(identity.ExecutableMode), 10),
		strconv.FormatUint(identity.ExecutableLinkCount, 10),
		strconv.FormatUint(identity.ExecutableBytes, 10),
		identity.ExecutableMtimeNS,
		identity.ExecutableCtimeNS,
		identity.ExecutableSHA256,
		identity.ActivationAuthority,
		identity.ExecutableAuthority,
	} {
		writeFramed(hash, []byte(value))
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func validateListenerInventoryRequest(request ListenerInventoryRequest) error {
	if request.SchemaVersion != ListenerInventoryRequestSchemaVersion ||
		request.Operation != ListenerInventoryOperation || request.PID <= 0 ||
		request.ExpectedParentPID <= 0 ||
		request.ExpectedEffectiveUID != request.ExpectedRealUID ||
		request.ExpectedStartedUnixMicroseconds <= 0 ||
		len(request.ExpectedIdentitySHA256) != sha256.Size*2 ||
		len(request.ObservationInvocationSHA256) != sha256.Size*2 ||
		strings.ToLower(request.ObservationInvocationSHA256) != request.ObservationInvocationSHA256 ||
		strings.ToLower(request.ExpectedIdentitySHA256) != request.ExpectedIdentitySHA256 {
		return ErrInvalidRequest
	}
	if _, err := hex.DecodeString(request.ExpectedIdentitySHA256); err != nil {
		return ErrInvalidRequest
	}
	if _, err := hex.DecodeString(request.ObservationInvocationSHA256); err != nil {
		return ErrInvalidRequest
	}
	return nil
}

func validateSocketObservations(sockets []SocketFDObservation) error {
	if sockets == nil || len(sockets) > listenerInventoryMaxSocketFDs || !sort.SliceIsSorted(sockets, func(left, right int) bool {
		return sockets[left].FD < sockets[right].FD
	}) {
		return ErrListenerInventoryInvalid
	}
	for index, socket := range sockets {
		if socket.FD < 0 || index > 0 && sockets[index-1].FD == socket.FD {
			return ErrListenerInventoryInvalid
		}
		switch socket.Family {
		case "NON_INET":
			if socket.Transport != "OTHER" || socket.SocketType != "OTHER" || socket.State != "NOT_APPLICABLE" || socket.LocalAddress != "NONE" || socket.LocalPort != 0 {
				return ErrListenerInventoryInvalid
			}
		case "IPV4", "IPV6":
			address, err := netip.ParseAddr(socket.LocalAddress)
			if err != nil || address.String() != socket.LocalAddress ||
				socket.Family == "IPV4" && !address.Is4() ||
				socket.Family == "IPV6" && !address.Is6() {
				return ErrListenerInventoryInvalid
			}
			switch socket.Transport {
			case "TCP":
				if socket.SocketType != "STREAM" || socket.State != "LISTEN" && socket.State != "NON_LISTEN" || socket.State == "LISTEN" && socket.LocalPort == 0 {
					return ErrListenerInventoryInvalid
				}
			case "UDP":
				if socket.SocketType != "DATAGRAM" || socket.State != "NOT_APPLICABLE" {
					return ErrListenerInventoryInvalid
				}
			default:
				return ErrListenerInventoryInvalid
			}
		default:
			return ErrListenerInventoryInvalid
		}
	}
	return nil
}

func validateListenerInventory(inventory ListenerInventory) error {
	if inventory.SchemaVersion != ListenerInventorySchemaVersion || inventory.Kind != ListenerInventoryKind ||
		inventory.Operation != ListenerInventoryOperation || inventory.PID <= 0 || inventory.ParentPID <= 0 ||
		inventory.EffectiveUID != inventory.RealUID || inventory.StartedUnixSeconds <= 0 ||
		inventory.StartedUnixMicroseconds/1_000_000 != inventory.StartedUnixSeconds ||
		inventory.StartedUnixMicroseconds%1_000_000 < 0 || inventory.StablePasses != 2 ||
		inventory.SocketFDCount != uint32(len(inventory.SocketFDs)) ||
		inventory.ActivationAuthority != "NONE" || inventory.ObservationAuthority != listenerObservationAuthority ||
		len(inventory.ObservationInvocationSHA256) != sha256.Size*2 ||
		strings.ToLower(inventory.ObservationInvocationSHA256) != inventory.ObservationInvocationSHA256 ||
		len(inventory.ProcessIdentitySHA256) != sha256.Size*2 ||
		strings.ToLower(inventory.ProcessIdentitySHA256) != inventory.ProcessIdentitySHA256 ||
		len(inventory.InventorySHA256) != sha256.Size*2 ||
		strings.ToLower(inventory.InventorySHA256) != inventory.InventorySHA256 {
		return ErrListenerInventoryInvalid
	}
	if _, err := hex.DecodeString(inventory.ProcessIdentitySHA256); err != nil {
		return ErrListenerInventoryInvalid
	}
	if _, err := hex.DecodeString(inventory.ObservationInvocationSHA256); err != nil {
		return ErrListenerInventoryInvalid
	}
	if _, err := hex.DecodeString(inventory.InventorySHA256); err != nil {
		return ErrListenerInventoryInvalid
	}
	identity := Identity{
		SchemaVersion:           IdentitySchemaVersion,
		Kind:                    IdentityKind,
		PID:                     inventory.PID,
		ParentPID:               inventory.ParentPID,
		EffectiveUID:            inventory.EffectiveUID,
		RealUID:                 inventory.RealUID,
		StartedUnixSeconds:      inventory.StartedUnixSeconds,
		StartedUnixMicroseconds: inventory.StartedUnixMicroseconds,
		IdentitySHA256:          inventory.ProcessIdentitySHA256,
		ActivationAuthority:     "NONE",
		ExecutableAuthority:     "NONE_OUTER_VERIFIER_REQUIRED",
	}
	if validateIdentity(identity) != nil || validateSocketObservations(inventory.SocketFDs) != nil || inventory.InventorySHA256 != listenerInventoryDigest(inventory) {
		return ErrListenerInventoryInvalid
	}
	return nil
}

func listenerInventoryDigest(inventory ListenerInventory) string {
	hash := sha256.New()
	writeFramed(hash, []byte(listenerInventoryDomain))
	for _, value := range []string{
		inventory.Operation,
		inventory.ObservationInvocationSHA256,
		strconv.FormatInt(int64(inventory.PID), 10),
		strconv.FormatInt(int64(inventory.ParentPID), 10),
		strconv.FormatUint(uint64(inventory.EffectiveUID), 10),
		strconv.FormatUint(uint64(inventory.RealUID), 10),
		strconv.FormatInt(inventory.StartedUnixMicroseconds, 10),
		inventory.ProcessIdentitySHA256,
		strconv.FormatUint(uint64(inventory.StablePasses), 10),
		strconv.FormatUint(uint64(inventory.SocketFDCount), 10),
	} {
		writeFramed(hash, []byte(value))
	}
	for _, socket := range inventory.SocketFDs {
		for _, value := range []string{
			strconv.FormatInt(int64(socket.FD), 10), socket.Family, socket.Transport,
			socket.SocketType, socket.State, socket.LocalAddress,
			strconv.FormatUint(uint64(socket.LocalPort), 10),
		} {
			writeFramed(hash, []byte(value))
		}
	}
	writeFramed(hash, []byte(inventory.ActivationAuthority))
	writeFramed(hash, []byte(inventory.ObservationAuthority))
	return hex.EncodeToString(hash.Sum(nil))
}

func validateRequest(request Request) error {
	if request.SchemaVersion != RequestSchemaVersion || request.PID <= 0 || request.ExpectedParentPID <= 0 {
		return ErrInvalidRequest
	}
	return nil
}

func writeFramed(writer io.Writer, value []byte) {
	var length [8]byte
	binary.BigEndian.PutUint64(length[:], uint64(len(value)))
	_, _ = writer.Write(length[:])
	_, _ = writer.Write(value)
}
