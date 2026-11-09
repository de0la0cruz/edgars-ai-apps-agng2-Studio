//go:build darwin

package processprobe

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func TestDarwinProcPIDPathRawZeroReturnParsesOnlyOneBoundedCanonicalPath(t *testing.T) {
	valid := "/private/tmp/agng-probe"
	observed, err := procPIDPathWithSyscall(123, func(pid int32, buffer []byte) (uintptr, unix.Errno) {
		if pid != 123 {
			t.Fatalf("pid=%d, want 123", pid)
		}
		copy(buffer, append([]byte(valid), 0))
		return 0, 0
	})
	if err != nil || observed != valid {
		t.Fatalf("observed=%q err=%v", observed, err)
	}

	tests := map[string]procPIDPathSyscall{
		"errno": func(_ int32, _ []byte) (uintptr, unix.Errno) {
			return ^uintptr(0), unix.EPERM
		},
		"empty": func(_ int32, _ []byte) (uintptr, unix.Errno) {
			return 0, 0
		},
		"no-nul": func(_ int32, buffer []byte) (uintptr, unix.Errno) {
			copy(buffer, bytes.Repeat([]byte{'a'}, len(buffer)))
			return 0, 0
		},
		"relative": func(_ int32, buffer []byte) (uintptr, unix.Errno) {
			copy(buffer, []byte("relative/path\x00"))
			return 0, 0
		},
		"nonclean": func(_ int32, buffer []byte) (uintptr, unix.Errno) {
			copy(buffer, []byte("/private/tmp/../tmp/agng-probe\x00"))
			return 0, 0
		},
	}
	for name, call := range tests {
		t.Run(name, func(t *testing.T) {
			if observed, err := procPIDPathWithSyscall(123, call); err == nil {
				t.Fatalf("observed=%q, want failure", observed)
			}
		})
	}
}

func TestDarwinProcPIDBSDInfoAcceptsOnlyOneExactKernelStruct(t *testing.T) {
	observed, err := procPIDBSDInfoWithSyscall(123, func(pid int32, info *procBSDInfo) (uintptr, unix.Errno) {
		if pid != 123 {
			t.Fatalf("pid=%d, want 123", pid)
		}
		info.PID = 123
		info.ParentPID = 45
		info.UID = 501
		info.RealUID = 501
		info.StartSeconds = 1_700_000_000
		info.StartMicroseconds = 123_456
		return 136, 0
	})
	if err != nil || observed != (kernelIdentity{
		pid: 123, parentPID: 45, effective: 501, real: 501,
		seconds: 1_700_000_000, micros: 123_456,
	}) {
		t.Fatalf("observed=%+v err=%v", observed, err)
	}

	tests := map[string]procPIDBSDInfoSyscall{
		"errno": func(_ int32, _ *procBSDInfo) (uintptr, unix.Errno) {
			return ^uintptr(0), unix.EPERM
		},
		"short": func(_ int32, info *procBSDInfo) (uintptr, unix.Errno) {
			info.PID = 123
			return 135, 0
		},
		"zero-pid": func(_ int32, _ *procBSDInfo) (uintptr, unix.Errno) {
			return 136, 0
		},
		"invalid-microseconds": func(_ int32, info *procBSDInfo) (uintptr, unix.Errno) {
			info.PID = 123
			info.StartSeconds = 1
			info.StartMicroseconds = 1_000_000
			return 136, 0
		},
	}
	for name, call := range tests {
		t.Run(name, func(t *testing.T) {
			if observed, err := procPIDBSDInfoWithSyscall(123, call); err == nil {
				t.Fatalf("observed=%+v, want failure", observed)
			}
		})
	}
	if _, err := procPIDBSDInfoWithSyscall(123, func(_ int32, _ *procBSDInfo) (uintptr, unix.Errno) {
		return ^uintptr(0), unix.ESRCH
	}); !errors.Is(err, ErrProcessNotFound) {
		t.Fatalf("missing-process error=%v, want ErrProcessNotFound", err)
	}
}

func TestDarwinProcPIDListSocketFDsIsSortedUniqueAndBounded(t *testing.T) {
	fds, err := procPIDListSocketFDsWithSyscall(123, func(pid int32, buffer []byte) (uintptr, unix.Errno) {
		if pid != 123 || len(buffer) != (procMaxFDRecords+1)*procFDInfoBytes {
			t.Fatalf("pid=%d bytes=%d", pid, len(buffer))
		}
		records := [][2]uint32{{9, procFDTypeSocket}, {2, 1}, {4, procFDTypeSocket}}
		for index, record := range records {
			offset := index * procFDInfoBytes
			binary.LittleEndian.PutUint32(buffer[offset:offset+4], record[0])
			binary.LittleEndian.PutUint32(buffer[offset+4:offset+8], record[1])
		}
		return uintptr(len(records) * procFDInfoBytes), 0
	})
	if err != nil || !reflect.DeepEqual(fds, []int32{4, 9}) {
		t.Fatalf("fds=%v err=%v", fds, err)
	}

	for name, call := range map[string]procPIDListFDsSyscall{
		"malformed-size": func(_ int32, _ []byte) (uintptr, unix.Errno) { return 9, 0 },
		"duplicate": func(_ int32, buffer []byte) (uintptr, unix.Errno) {
			for index := 0; index < 2; index++ {
				offset := index * procFDInfoBytes
				binary.LittleEndian.PutUint32(buffer[offset:offset+4], 7)
				binary.LittleEndian.PutUint32(buffer[offset+4:offset+8], procFDTypeSocket)
			}
			return 2 * procFDInfoBytes, 0
		},
		"overflow": func(_ int32, _ []byte) (uintptr, unix.Errno) {
			return uintptr((procMaxFDRecords + 1) * procFDInfoBytes), 0
		},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := procPIDListSocketFDsWithSyscall(123, call); err == nil {
				t.Fatal("want bounded failure")
			}
		})
	}
}

func TestDarwinSocketFDLayoutMatchesPinnedSDKABI(t *testing.T) {
	// Compiled against this release Mac's sys/proc_info.h:
	// sizeof(proc_fdinfo)=8, sizeof(socket_fdinfo)=792, and these are
	// absolute socket_fdinfo offsets (not socket_info-relative offsets).
	if procFDInfoBytes != 8 || procSocketFDInfoBytes != 792 ||
		procSocketInfoTypeOffset != 176 || procSocketInfoProtocolOffset != 180 ||
		procSocketInfoFamilyOffset != 184 || procSocketInfoKindOffset != 256 ||
		procSocketInfoProtocolBase != 264 ||
		procSocketInfoProtocolBase+procInSocketLocalPortOffset != 268 ||
		procSocketInfoProtocolBase+procInSocketVFlagOffset != 288 ||
		procSocketInfoProtocolBase+procInSocketLocalAddrOffset != 312 ||
		procSocketInfoProtocolBase+procTCPStateOffset != 344 {
		t.Fatal("Darwin proc_info socket ABI constants drifted")
	}
}

func darwinInternetSocketFixture(family int32, protocol int32, socketType int32, kind int32, tcpState int32, address net.IP, port uint16) []byte {
	body := make([]byte, procSocketFDInfoBytes)
	binary.LittleEndian.PutUint32(body[procSocketInfoTypeOffset:procSocketInfoTypeOffset+4], uint32(socketType))
	binary.LittleEndian.PutUint32(body[procSocketInfoProtocolOffset:procSocketInfoProtocolOffset+4], uint32(protocol))
	binary.LittleEndian.PutUint32(body[procSocketInfoFamilyOffset:procSocketInfoFamilyOffset+4], uint32(family))
	binary.LittleEndian.PutUint32(body[procSocketInfoKindOffset:procSocketInfoKindOffset+4], uint32(kind))
	binary.LittleEndian.PutUint32(body[procSocketInfoProtocolBase+procTCPStateOffset:procSocketInfoProtocolBase+procTCPStateOffset+4], uint32(tcpState))
	portOffset := procSocketInfoProtocolBase + procInSocketLocalPortOffset
	binary.BigEndian.PutUint16(body[portOffset:portOffset+2], port)
	addressOffset := procSocketInfoProtocolBase + procInSocketLocalAddrOffset
	if family == darwinAFInet {
		body[procSocketInfoProtocolBase+procInSocketVFlagOffset] = 1
		copy(body[addressOffset+12:addressOffset+16], address.To4())
	} else {
		body[procSocketInfoProtocolBase+procInSocketVFlagOffset] = 2
		copy(body[addressOffset:addressOffset+16], address.To16())
	}
	return body
}

func TestDarwinSocketFDProjectionClassifiesInternetListenersWithoutPointers(t *testing.T) {
	for name, test := range map[string]struct {
		body []byte
		want SocketFDObservation
	}{
		"ipv4-tcp-listen": {
			body: darwinInternetSocketFixture(darwinAFInet, darwinIPProtoTCP, darwinSockStream, darwinSocketInfoTCP, darwinTCPStateListen, net.ParseIP("127.0.0.1"), 27657),
			want: SocketFDObservation{FD: 8, Family: "IPV4", Transport: "TCP", SocketType: "STREAM", State: "LISTEN", LocalAddress: "127.0.0.1", LocalPort: 27657},
		},
		"ipv4-wildcard-tcp-listen": {
			body: darwinInternetSocketFixture(darwinAFInet, darwinIPProtoTCP, darwinSockStream, darwinSocketInfoTCP, darwinTCPStateListen, net.ParseIP("0.0.0.0"), 27656),
			want: SocketFDObservation{FD: 8, Family: "IPV4", Transport: "TCP", SocketType: "STREAM", State: "LISTEN", LocalAddress: "0.0.0.0", LocalPort: 27656},
		},
		"ipv6-tcp-listen": {
			body: darwinInternetSocketFixture(darwinAFInet6, darwinIPProtoTCP, darwinSockStream, darwinSocketInfoTCP, darwinTCPStateListen, net.ParseIP("::1"), 27657),
			want: SocketFDObservation{FD: 8, Family: "IPV6", Transport: "TCP", SocketType: "STREAM", State: "LISTEN", LocalAddress: "::1", LocalPort: 27657},
		},
		"ipv6-udp": {
			body: darwinInternetSocketFixture(darwinAFInet6, darwinIPProtoUDP, darwinSockDatagram, darwinSocketInfoIn, 0, net.ParseIP("::1"), 9999),
			want: SocketFDObservation{FD: 8, Family: "IPV6", Transport: "UDP", SocketType: "DATAGRAM", State: "NOT_APPLICABLE", LocalAddress: "::1", LocalPort: 9999},
		},
	} {
		t.Run(name, func(t *testing.T) {
			// Kernel pointers may be populated, but no pointer-bearing field is
			// ever projected into the stable receipt.
			binary.LittleEndian.PutUint64(test.body[160:168], 0xdeadbeef)
			observed, err := parseDarwinSocketFDInfo(8, test.body)
			if err != nil || observed != test.want {
				t.Fatalf("observed=%+v err=%v want=%+v", observed, err, test.want)
			}
		})
	}

	hostile := darwinInternetSocketFixture(darwinAFInet, darwinIPProtoTCP, darwinSockDatagram, darwinSocketInfoTCP, darwinTCPStateListen, net.ParseIP("0.0.0.0"), 27657)
	if _, err := parseDarwinSocketFDInfo(8, hostile); !errors.Is(err, ErrListenerInventoryInvalid) {
		t.Fatalf("incoherent socket error=%v, want ErrListenerInventoryInvalid", err)
	}
}

func TestDarwinSocketFDInfoRequiresExactKernelStructAndMapsFDChurn(t *testing.T) {
	body := darwinInternetSocketFixture(darwinAFInet, darwinIPProtoTCP, darwinSockStream, darwinSocketInfoTCP, darwinTCPStateListen, net.ParseIP("127.0.0.1"), 27656)
	observed, err := procPIDSocketFDInfoWithSyscall(123, 7, func(pid int32, fd int32, buffer []byte) (uintptr, unix.Errno) {
		if pid != 123 || fd != 7 || len(buffer) != procSocketFDInfoBytes {
			t.Fatalf("pid=%d fd=%d bytes=%d", pid, fd, len(buffer))
		}
		copy(buffer, body)
		return procSocketFDInfoBytes, 0
	})
	if err != nil || observed.LocalPort != 27656 || observed.State != "LISTEN" {
		t.Fatalf("observed=%+v err=%v", observed, err)
	}
	if _, err := procPIDSocketFDInfoWithSyscall(123, 7, func(_ int32, _ int32, _ []byte) (uintptr, unix.Errno) {
		return ^uintptr(0), unix.EBADF
	}); !errors.Is(err, ErrListenerInventoryUnstable) {
		t.Fatalf("fd churn error=%v, want ErrListenerInventoryUnstable", err)
	}
	if _, err := procPIDSocketFDInfoWithSyscall(123, 7, func(_ int32, _ int32, _ []byte) (uintptr, unix.Errno) {
		return procSocketFDInfoBytes - 1, 0
	}); !errors.Is(err, ErrListenerInventoryInvalid) {
		t.Fatalf("short struct error=%v, want ErrListenerInventoryInvalid", err)
	}
}

func TestDarwinSiblingProcessIdentityUsesProcPIDInfo(t *testing.T) {
	if os.Getenv("AGNG_PROCESS_PROBE_SIBLING_HELPER") == "1" {
		pid, err := strconv.Atoi(os.Getenv("AGNG_PROCESS_PROBE_TARGET_PID"))
		if err != nil {
			t.Fatal(err)
		}
		parentPID, err := strconv.Atoi(os.Getenv("AGNG_PROCESS_PROBE_TARGET_PARENT_PID"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := Inspect(Request{
			SchemaVersion:        RequestSchemaVersion,
			PID:                  int32(pid),
			ExpectedParentPID:    int32(parentPID),
			ExpectedEffectiveUID: uint32(os.Geteuid()),
			ExpectedRealUID:      uint32(os.Getuid()),
		}); err != nil {
			t.Fatal(err)
		}
		return
	}
	target := exec.Command("/bin/sleep", "5")
	target.Env = []string{}
	target.Dir = "/"
	if err := target.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = target.Process.Kill()
		_ = target.Wait()
	}()
	helper := exec.Command(os.Args[0], "-test.run=^TestDarwinSiblingProcessIdentityUsesProcPIDInfo$")
	helper.Env = append(os.Environ(),
		"AGNG_PROCESS_PROBE_SIBLING_HELPER=1",
		fmt.Sprintf("AGNG_PROCESS_PROBE_TARGET_PID=%d", target.Process.Pid),
		fmt.Sprintf("AGNG_PROCESS_PROBE_TARGET_PARENT_PID=%d", os.Getpid()),
	)
	if output, err := helper.CombinedOutput(); err != nil {
		t.Fatalf("sibling helper failed: %v; output=%s", err, output)
	}
}

func copyCurrentTestMachOFixture(t *testing.T) (*os.File, string) {
	t.Helper()
	sourcePath, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	source, err := os.Open(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	directory := t.TempDir()
	if err := os.Chmod(directory, 0o700); err != nil {
		t.Fatal(err)
	}
	fixturePath := filepath.Join(directory, "owner-built-test-target")
	fixture, err := os.OpenFile(fixturePath, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o500)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(fixture, source); err != nil {
		fixture.Close()
		t.Fatal(err)
	}
	if err := fixture.Sync(); err != nil {
		fixture.Close()
		t.Fatal(err)
	}
	if err := os.Chmod(fixturePath, 0o500); err != nil {
		fixture.Close()
		t.Fatal(err)
	}
	return fixture, fixturePath
}

func TestDarwinOwnerBuiltSiblingExecutableTarget(t *testing.T) {
	if os.Getenv("AGNG_PROCESS_PROBE_EXECUTABLE_TARGET") == "1" {
		time.Sleep(5 * time.Second)
	}
}

func TestDarwinSiblingProcessExecutableMatchesOwnerBuiltVnode(t *testing.T) {
	if encoded := os.Getenv("AGNG_PROCESS_PROBE_EXECUTABLE_REQUEST"); encoded != "" {
		var request ExecutableRequest
		if err := json.Unmarshal([]byte(encoded), &request); err != nil {
			t.Fatal(err)
		}
		if _, err := InspectExecutable(request); err != nil {
			t.Fatal(err)
		}
		return
	}
	fixture, fixturePath := copyCurrentTestMachOFixture(t)
	defer fixture.Close()
	target := exec.Command(fixturePath, "-test.run=^TestDarwinOwnerBuiltSiblingExecutableTarget$")
	target.Env = []string{"AGNG_PROCESS_PROBE_EXECUTABLE_TARGET=1"}
	target.Dir = "/"
	if err := target.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = target.Process.Kill()
		_ = target.Wait()
	}()
	request := executableRequestForFile(t, fixture, target.Process.Pid)
	body, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	helper := exec.Command(
		os.Args[0],
		"-test.run=^TestDarwinSiblingProcessExecutableMatchesOwnerBuiltVnode$",
	)
	helper.Env = append(os.Environ(), "AGNG_PROCESS_PROBE_EXECUTABLE_REQUEST="+string(body))
	if output, err := helper.CombinedOutput(); err != nil {
		t.Fatalf("sibling executable helper failed: %v; output=%s", err, output)
	}
}

func copyMachOFixture(t *testing.T) (*os.File, string) {
	t.Helper()
	directory := t.TempDir()
	if err := os.Chmod(directory, 0o700); err != nil {
		t.Fatal(err)
	}
	testExecutable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	source, err := os.Open(testExecutable)
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	fixturePath := filepath.Join(directory, "processprobe-fixture")
	fixture, err := os.OpenFile(fixturePath, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o500)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(fixture, source); err != nil {
		fixture.Close()
		t.Fatal(err)
	}
	if err := fixture.Sync(); err != nil {
		fixture.Close()
		t.Fatal(err)
	}
	if err := os.Chmod(fixturePath, 0o500); err != nil {
		fixture.Close()
		t.Fatal(err)
	}
	return fixture, fixturePath
}

func TestProcessProbeExecutableFixture(t *testing.T) {
	if os.Getenv("GO_WANT_PROCESSPROBE_EXECUTABLE_FIXTURE") != "1" {
		return
	}
	time.Sleep(30 * time.Second)
	os.Exit(0)
}

func executableRequestForFile(t *testing.T, fixture *os.File, pid int) ExecutableRequest {
	t.Helper()
	if _, err := fixture.Seek(0, 0); err != nil {
		t.Fatal(err)
	}
	hash := sha256.New()
	if _, err := io.Copy(hash, fixture); err != nil {
		t.Fatal(err)
	}
	var stat unix.Stat_t
	if err := unix.Fstat(int(fixture.Fd()), &stat); err != nil {
		t.Fatal(err)
	}
	mtimeNS, mtimeOK := timespecNS(stat.Mtim.Sec, stat.Mtim.Nsec)
	ctimeNS, ctimeOK := timespecNS(stat.Ctim.Sec, stat.Ctim.Nsec)
	if !mtimeOK || !ctimeOK || stat.Dev <= 0 || stat.Size <= 0 {
		t.Fatalf("invalid fixture stat: %+v", stat)
	}
	return ExecutableRequest{
		SchemaVersion:               ExecutableRequestSchemaVersion,
		PID:                         int32(pid),
		ExpectedParentPID:           int32(os.Getpid()),
		ExpectedEffectiveUID:        uint32(os.Geteuid()),
		ExpectedRealUID:             uint32(os.Getuid()),
		ExpectedExecutableDevice:    strconv.FormatUint(uint64(stat.Dev), 10),
		ExpectedExecutableInode:     strconv.FormatUint(stat.Ino, 10),
		ExpectedExecutableUID:       stat.Uid,
		ExpectedExecutableMode:      uint32(stat.Mode & 0o777),
		ExpectedExecutableLinkCount: uint64(stat.Nlink),
		ExpectedExecutableBytes:     uint64(stat.Size),
		ExpectedExecutableMtimeNS:   strconv.FormatInt(mtimeNS, 10),
		ExpectedExecutableCtimeNS:   strconv.FormatInt(ctimeNS, 10),
		ExpectedExecutableSHA256:    fmt.Sprintf("%x", hash.Sum(nil)),
	}
}

func TestDarwinCurrentProcessIdentityIsStableAndHighResolution(t *testing.T) {
	request := Request{
		SchemaVersion:        RequestSchemaVersion,
		PID:                  int32(os.Getpid()),
		ExpectedParentPID:    int32(os.Getppid()),
		ExpectedEffectiveUID: uint32(os.Geteuid()),
		ExpectedRealUID:      uint32(os.Getuid()),
	}
	first, err := Inspect(request)
	if err != nil {
		t.Fatal(err)
	}
	second, err := Inspect(request)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(first, second) {
		t.Fatalf("stable process identity changed:\nfirst=%+v\nsecond=%+v", first, second)
	}
	if first.EffectiveUID != uint32(os.Geteuid()) || first.RealUID != uint32(os.Getuid()) {
		t.Fatalf("process uid identity mismatch: %+v", first)
	}
	if first.StartedUnixMicroseconds%1_000_000 < 0 || first.IdentitySHA256 == "" {
		t.Fatalf("process start identity is invalid: %+v", first)
	}
}

func TestDarwinCurrentProcessListenerInventoryFindsLiveLoopbackTCPListener(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	port := uint16(listener.Addr().(*net.TCPAddr).Port)
	identityRequest := Request{
		SchemaVersion:        RequestSchemaVersion,
		PID:                  int32(os.Getpid()),
		ExpectedParentPID:    int32(os.Getppid()),
		ExpectedEffectiveUID: uint32(os.Geteuid()),
		ExpectedRealUID:      uint32(os.Getuid()),
	}
	identity, err := Inspect(identityRequest)
	if err != nil {
		t.Fatal(err)
	}
	inventory, err := InspectListenerInventory(ListenerInventoryRequest{
		SchemaVersion:                   ListenerInventoryRequestSchemaVersion,
		Operation:                       ListenerInventoryOperation,
		ObservationInvocationSHA256:     strings.Repeat("b", 64),
		PID:                             identity.PID,
		ExpectedParentPID:               identity.ParentPID,
		ExpectedEffectiveUID:            identity.EffectiveUID,
		ExpectedRealUID:                 identity.RealUID,
		ExpectedStartedUnixMicroseconds: identity.StartedUnixMicroseconds,
		ExpectedIdentitySHA256:          identity.IdentitySHA256,
	})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, socket := range inventory.SocketFDs {
		if socket.Family == "IPV4" && socket.Transport == "TCP" && socket.State == "LISTEN" && socket.LocalAddress == "127.0.0.1" && socket.LocalPort == port {
			found = true
		}
	}
	if !found {
		t.Fatalf("live loopback listener 127.0.0.1:%d absent from %+v", port, inventory.SocketFDs)
	}
}

func TestDarwinExpectedParentAndUIDMismatchFailsClosed(t *testing.T) {
	base := Request{
		SchemaVersion:        RequestSchemaVersion,
		PID:                  int32(os.Getpid()),
		ExpectedParentPID:    int32(os.Getppid()),
		ExpectedEffectiveUID: uint32(os.Geteuid()),
		ExpectedRealUID:      uint32(os.Getuid()),
	}
	mutations := []Request{
		func() Request { value := base; value.ExpectedParentPID++; return value }(),
		func() Request { value := base; value.ExpectedEffectiveUID++; return value }(),
		func() Request { value := base; value.ExpectedRealUID++; return value }(),
	}
	for _, request := range mutations {
		if _, err := Inspect(request); !errors.Is(err, ErrIdentityMismatch) {
			t.Fatalf("mismatched expected identity error=%v, want ErrIdentityMismatch", err)
		}
	}
}

func TestDarwinMissingProcessFailsClosed(t *testing.T) {
	if _, err := Inspect(Request{
		SchemaVersion:        RequestSchemaVersion,
		PID:                  math.MaxInt32,
		ExpectedParentPID:    1,
		ExpectedEffectiveUID: uint32(os.Geteuid()),
		ExpectedRealUID:      uint32(os.Getuid()),
	}); !errors.Is(err, ErrProcessNotFound) {
		t.Fatalf("error=%v, want ErrProcessNotFound", err)
	}
}

func TestDarwinRealMachOProcessExecutableMatchesRetainedVnodeAndBytes(t *testing.T) {
	fixture, fixturePath := copyMachOFixture(t)
	defer fixture.Close()
	command := exec.Command(fixturePath, "-test.run=^TestProcessProbeExecutableFixture$")
	command.Env = []string{"GO_WANT_PROCESSPROBE_EXECUTABLE_FIXTURE=1"}
	command.Dir = "/"
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = command.Process.Kill()
		_ = command.Wait()
	}()
	request := executableRequestForFile(t, fixture, command.Process.Pid)
	identity, err := InspectExecutable(request)
	if err != nil {
		t.Fatal(err)
	}
	if identity.PID != int32(command.Process.Pid) ||
		identity.ExecutableDevice != request.ExpectedExecutableDevice ||
		identity.ExecutableInode != request.ExpectedExecutableInode ||
		identity.ExecutableSHA256 != request.ExpectedExecutableSHA256 ||
		identity.ActivationAuthority != "NONE" {
		t.Fatalf("unexpected executable identity: %+v", identity)
	}
	physicalFixturePath, err := filepath.EvalSymlinks(fixturePath)
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := procPIDPath(int32(command.Process.Pid))
	if err != nil || resolved != physicalFixturePath {
		t.Fatalf("proc_pidpath=%q err=%v, want %q", resolved, err, physicalFixturePath)
	}
	hostile := request
	hostile.ExpectedExecutableInode = strconv.FormatUint(mustIncrementUint(t, request.ExpectedExecutableInode), 10)
	if _, err := InspectExecutable(hostile); !errors.Is(err, ErrExecutableMismatch) {
		t.Fatalf("mismatched retained vnode error=%v, want ErrExecutableMismatch", err)
	}
}

func mustIncrementUint(t *testing.T, value string) uint64 {
	t.Helper()
	parsed, err := strconv.ParseUint(value, 10, 64)
	if err != nil || parsed == math.MaxUint64 {
		t.Fatalf("cannot increment %q", value)
	}
	return parsed + 1
}
