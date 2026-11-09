//go:build darwin

package processprobe

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/netip"
	"os"
	"path/filepath"
	"sort"
	"unsafe"

	"golang.org/x/sys/unix"
)

const (
	procInfoCallPIDInfo          = 2
	procPIDTBSDInfo              = 3
	procPIDPathInfo              = 11
	procPIDPathMaxBytes          = 4 * 1024
	procInfoCallPIDFDInfo        = 3
	procPIDListFDs               = 1
	procPIDFDSocketInfo          = 3
	procFDTypeSocket             = 2
	procFDInfoBytes              = 8
	procSocketFDInfoBytes        = 792
	procSocketInfoTypeOffset     = 176
	procSocketInfoProtocolOffset = 180
	procSocketInfoFamilyOffset   = 184
	procSocketInfoKindOffset     = 256
	procSocketInfoProtocolBase   = 264
	procInSocketLocalPortOffset  = 4
	procInSocketVFlagOffset      = 24
	procInSocketLocalAddrOffset  = 48
	procTCPStateOffset           = 80
	procMaxFDRecords             = 512
	darwinAFInet                 = 2
	darwinAFInet6                = 30
	darwinSockStream             = 1
	darwinSockDatagram           = 2
	darwinIPProtoTCP             = 6
	darwinIPProtoUDP             = 17
	darwinSocketInfoIn           = 1
	darwinSocketInfoTCP          = 2
	darwinTCPStateListen         = 1
)

type procBSDInfo struct {
	Flags             uint32
	Status            uint32
	ExitStatus        uint32
	PID               uint32
	ParentPID         uint32
	UID               uint32
	GID               uint32
	RealUID           uint32
	RealGID           uint32
	SavedUID          uint32
	SavedGID          uint32
	Reserved          uint32
	Command           [16]byte
	Name              [32]byte
	Files             uint32
	ProcessGroup      uint32
	JobControl        uint32
	TerminalDev       uint32
	TerminalGroup     uint32
	Nice              int32
	StartSeconds      uint64
	StartMicroseconds uint64
}

type procPIDBSDInfoSyscall func(pid int32, info *procBSDInfo) (uintptr, unix.Errno)

func rawProcPIDBSDInfoSyscall(pid int32, info *procBSDInfo) (uintptr, unix.Errno) {
	result, _, errno := unix.Syscall6(
		unix.SYS_PROC_INFO,
		procInfoCallPIDInfo,
		uintptr(pid),
		procPIDTBSDInfo,
		0,
		uintptr(unsafe.Pointer(info)),
		unsafe.Sizeof(*info),
	)
	return result, errno
}

func procPIDBSDInfoWithSyscall(pid int32, call procPIDBSDInfoSyscall) (kernelIdentity, error) {
	if pid <= 0 || unsafe.Sizeof(procBSDInfo{}) != 136 {
		return kernelIdentity{}, ErrInvalidIdentity
	}
	var info procBSDInfo
	result, errno := call(pid, &info)
	if errno != 0 {
		if errors.Is(errno, unix.ESRCH) || errors.Is(errno, unix.ENOENT) {
			return kernelIdentity{}, ErrProcessNotFound
		}
		return kernelIdentity{}, ErrInvalidIdentity
	}
	if result != unsafe.Sizeof(info) || info.PID == 0 || info.PID > uint32(^uint32(0)>>1) ||
		info.ParentPID > uint32(^uint32(0)>>1) || info.StartSeconds > uint64(^uint64(0)>>1) ||
		info.StartMicroseconds >= 1_000_000 {
		return kernelIdentity{}, ErrInvalidIdentity
	}
	return kernelIdentity{
		pid:       int32(info.PID),
		parentPID: int32(info.ParentPID),
		effective: info.UID,
		real:      info.RealUID,
		seconds:   int64(info.StartSeconds),
		micros:    int32(info.StartMicroseconds),
	}, nil
}

func inspectKernelProcess(pid int32) (kernelIdentity, error) {
	return procPIDBSDInfoWithSyscall(pid, rawProcPIDBSDInfoSyscall)
}

type procPIDPathSyscall func(pid int32, buffer []byte) (uintptr, unix.Errno)

func rawProcPIDPathSyscall(pid int32, buffer []byte) (uintptr, unix.Errno) {
	result, _, errno := unix.Syscall6(
		unix.SYS_PROC_INFO,
		procInfoCallPIDInfo,
		uintptr(pid),
		procPIDPathInfo,
		0,
		uintptr(unsafe.Pointer(&buffer[0])),
		uintptr(len(buffer)),
	)
	return result, errno
}

func procPIDPathWithSyscall(pid int32, call procPIDPathSyscall) (string, error) {
	buffer := make([]byte, procPIDPathMaxBytes)
	_, errno := call(pid, buffer)
	if errno != 0 {
		if errors.Is(errno, unix.ESRCH) || errors.Is(errno, unix.ENOENT) {
			return "", ErrProcessNotFound
		}
		return "", ErrInvalidIdentity
	}
	// PROC_PIDPATHINFO copies a NUL-terminated path but intentionally leaves
	// the raw syscall retval at zero. Apple's libproc wrapper likewise ignores
	// that count and derives the length from the bounded destination buffer.
	terminator := bytes.IndexByte(buffer, 0)
	if terminator <= 0 {
		return "", ErrInvalidIdentity
	}
	body := buffer[:terminator]
	if len(body) == 0 || !filepath.IsAbs(string(body)) || filepath.Clean(string(body)) != string(body) {
		return "", ErrInvalidIdentity
	}
	return string(body), nil
}

func procPIDPath(pid int32) (string, error) {
	return procPIDPathWithSyscall(pid, rawProcPIDPathSyscall)
}

func timespecNS(seconds int64, nanoseconds int64) (int64, bool) {
	if seconds <= 0 || nanoseconds < 0 || nanoseconds >= 1_000_000_000 || seconds > (1<<63-1-nanoseconds)/1_000_000_000 {
		return 0, false
	}
	return seconds*1_000_000_000 + nanoseconds, true
}

func sameExecutableStat(left, right unix.Stat_t) bool {
	return left.Dev == right.Dev && left.Ino == right.Ino && left.Uid == right.Uid &&
		left.Mode == right.Mode && left.Nlink == right.Nlink && left.Size == right.Size &&
		left.Mtim == right.Mtim && left.Ctim == right.Ctim
}

func inspectKernelExecutable(pid int32) (kernelExecutableIdentity, error) {
	executablePath, err := procPIDPath(pid)
	if err != nil {
		return kernelExecutableIdentity{}, err
	}
	resolved, err := filepath.EvalSymlinks(executablePath)
	if err != nil || resolved != executablePath {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	var pathname unix.Stat_t
	if err := unix.Lstat(executablePath, &pathname); err != nil {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	if pathname.Mode&unix.S_IFMT != unix.S_IFREG || pathname.Mode&0o777 != 0o500 || pathname.Nlink != 1 {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	fd, err := unix.Open(executablePath, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	file := os.NewFile(uintptr(fd), "aen-process-executable")
	if file == nil {
		_ = unix.Close(fd)
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	defer file.Close()
	var before unix.Stat_t
	if err := unix.Fstat(fd, &before); err != nil || !sameExecutableStat(pathname, before) || before.Size <= 0 {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	hash := sha256.New()
	written, err := io.Copy(hash, io.LimitReader(file, 512*1024*1024+1))
	if err != nil || written != before.Size || written > 512*1024*1024 {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	var after unix.Stat_t
	if err := unix.Fstat(fd, &after); err != nil || !sameExecutableStat(before, after) {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	var pathnameAfter unix.Stat_t
	if err := unix.Lstat(executablePath, &pathnameAfter); err != nil || !sameExecutableStat(before, pathnameAfter) {
		return kernelExecutableIdentity{}, ErrExecutableMismatch
	}
	executablePathAfter, err := procPIDPath(pid)
	if err != nil || executablePathAfter != executablePath {
		return kernelExecutableIdentity{}, ErrExecutableMismatch
	}
	mtimeNS, mtimeOK := timespecNS(before.Mtim.Sec, before.Mtim.Nsec)
	ctimeNS, ctimeOK := timespecNS(before.Ctim.Sec, before.Ctim.Nsec)
	if !mtimeOK || !ctimeOK || before.Dev < 0 || before.Size < 0 {
		return kernelExecutableIdentity{}, ErrInvalidIdentity
	}
	return kernelExecutableIdentity{
		device:    uint64(before.Dev),
		inode:     before.Ino,
		uid:       before.Uid,
		mode:      uint32(before.Mode & 0o777),
		linkCount: uint64(before.Nlink),
		bytes:     uint64(before.Size),
		mtimeNS:   mtimeNS,
		ctimeNS:   ctimeNS,
		sha256:    fmt.Sprintf("%x", hash.Sum(nil)),
	}, nil
}

type procPIDListFDsSyscall func(pid int32, buffer []byte) (uintptr, unix.Errno)

func rawProcPIDListFDsSyscall(pid int32, buffer []byte) (uintptr, unix.Errno) {
	if len(buffer) == 0 {
		return 0, unix.EINVAL
	}
	result, _, errno := unix.Syscall6(
		unix.SYS_PROC_INFO,
		procInfoCallPIDInfo,
		uintptr(pid),
		procPIDListFDs,
		0,
		uintptr(unsafe.Pointer(&buffer[0])),
		uintptr(len(buffer)),
	)
	return result, errno
}

func procPIDListSocketFDsWithSyscall(pid int32, call procPIDListFDsSyscall) ([]int32, error) {
	if pid <= 0 || call == nil {
		return nil, ErrListenerInventoryInvalid
	}
	// One sentinel record makes truncation a bounded failure rather than a
	// silently incomplete absence claim.
	buffer := make([]byte, (procMaxFDRecords+1)*procFDInfoBytes)
	result, errno := call(pid, buffer)
	if errno != 0 {
		if errors.Is(errno, unix.ESRCH) || errors.Is(errno, unix.ENOENT) {
			return nil, ErrProcessNotFound
		}
		return nil, ErrListenerInventoryInvalid
	}
	if result > uintptr(len(buffer)) || result%procFDInfoBytes != 0 {
		return nil, ErrListenerInventoryInvalid
	}
	records := int(result) / procFDInfoBytes
	if records > procMaxFDRecords {
		return nil, ErrListenerInventoryBounds
	}
	allFDs := make(map[int32]struct{}, records)
	socketFDs := make([]int32, 0)
	for index := 0; index < records; index++ {
		offset := index * procFDInfoBytes
		fd := int32(binary.LittleEndian.Uint32(buffer[offset : offset+4]))
		fdType := binary.LittleEndian.Uint32(buffer[offset+4 : offset+8])
		if fd < 0 {
			return nil, ErrListenerInventoryInvalid
		}
		if _, exists := allFDs[fd]; exists {
			return nil, ErrListenerInventoryInvalid
		}
		allFDs[fd] = struct{}{}
		if fdType == procFDTypeSocket {
			socketFDs = append(socketFDs, fd)
		}
	}
	if len(socketFDs) > listenerInventoryMaxSocketFDs {
		return nil, ErrListenerInventoryBounds
	}
	sort.Slice(socketFDs, func(left, right int) bool { return socketFDs[left] < socketFDs[right] })
	return socketFDs, nil
}

func procPIDListSocketFDs(pid int32) ([]int32, error) {
	return procPIDListSocketFDsWithSyscall(pid, rawProcPIDListFDsSyscall)
}

type procPIDSocketFDInfoSyscall func(pid int32, fd int32, buffer []byte) (uintptr, unix.Errno)

func rawProcPIDSocketFDInfoSyscall(pid int32, fd int32, buffer []byte) (uintptr, unix.Errno) {
	if len(buffer) == 0 {
		return 0, unix.EINVAL
	}
	result, _, errno := unix.Syscall6(
		unix.SYS_PROC_INFO,
		procInfoCallPIDFDInfo,
		uintptr(pid),
		procPIDFDSocketInfo,
		uintptr(fd),
		uintptr(unsafe.Pointer(&buffer[0])),
		uintptr(len(buffer)),
	)
	return result, errno
}

func procPIDSocketFDInfoWithSyscall(pid int32, fd int32, call procPIDSocketFDInfoSyscall) (SocketFDObservation, error) {
	if pid <= 0 || fd < 0 || call == nil {
		return SocketFDObservation{}, ErrListenerInventoryInvalid
	}
	buffer := make([]byte, procSocketFDInfoBytes)
	result, errno := call(pid, fd, buffer)
	if errno != 0 {
		if errors.Is(errno, unix.ESRCH) || errors.Is(errno, unix.ENOENT) {
			return SocketFDObservation{}, ErrProcessNotFound
		}
		if errors.Is(errno, unix.EBADF) {
			return SocketFDObservation{}, ErrListenerInventoryUnstable
		}
		return SocketFDObservation{}, ErrListenerInventoryInvalid
	}
	if result != procSocketFDInfoBytes {
		return SocketFDObservation{}, ErrListenerInventoryInvalid
	}
	return parseDarwinSocketFDInfo(fd, buffer)
}

func procPIDSocketFDInfo(pid int32, fd int32) (SocketFDObservation, error) {
	return procPIDSocketFDInfoWithSyscall(pid, fd, rawProcPIDSocketFDInfoSyscall)
}

func parseDarwinSocketFDInfo(fd int32, body []byte) (SocketFDObservation, error) {
	if fd < 0 || len(body) != procSocketFDInfoBytes {
		return SocketFDObservation{}, ErrListenerInventoryInvalid
	}
	socketType := int32(binary.LittleEndian.Uint32(body[procSocketInfoTypeOffset : procSocketInfoTypeOffset+4]))
	protocol := int32(binary.LittleEndian.Uint32(body[procSocketInfoProtocolOffset : procSocketInfoProtocolOffset+4]))
	family := int32(binary.LittleEndian.Uint32(body[procSocketInfoFamilyOffset : procSocketInfoFamilyOffset+4]))
	kind := int32(binary.LittleEndian.Uint32(body[procSocketInfoKindOffset : procSocketInfoKindOffset+4]))
	if family != darwinAFInet && family != darwinAFInet6 {
		return SocketFDObservation{
			FD: fd, Family: "NON_INET", Transport: "OTHER", SocketType: "OTHER",
			State: "NOT_APPLICABLE", LocalAddress: "NONE", LocalPort: 0,
		}, nil
	}
	transport := ""
	typeName := ""
	state := "NOT_APPLICABLE"
	switch {
	case kind == darwinSocketInfoTCP && protocol == darwinIPProtoTCP && socketType == darwinSockStream:
		transport = "TCP"
		typeName = "STREAM"
		tcpState := int32(binary.LittleEndian.Uint32(body[procSocketInfoProtocolBase+procTCPStateOffset : procSocketInfoProtocolBase+procTCPStateOffset+4]))
		if tcpState < 0 || tcpState > 11 {
			return SocketFDObservation{}, ErrListenerInventoryInvalid
		}
		state = "NON_LISTEN"
		if tcpState == darwinTCPStateListen {
			state = "LISTEN"
		}
	case kind == darwinSocketInfoIn && protocol == darwinIPProtoUDP && socketType == darwinSockDatagram:
		transport = "UDP"
		typeName = "DATAGRAM"
	default:
		return SocketFDObservation{}, ErrListenerInventoryInvalid
	}
	portOffset := procSocketInfoProtocolBase + procInSocketLocalPortOffset
	if body[portOffset+2] != 0 || body[portOffset+3] != 0 {
		return SocketFDObservation{}, ErrListenerInventoryInvalid
	}
	localPort := binary.BigEndian.Uint16(body[portOffset : portOffset+2])
	vflag := body[procSocketInfoProtocolBase+procInSocketVFlagOffset]
	addressOffset := procSocketInfoProtocolBase + procInSocketLocalAddrOffset
	familyName := "IPV4"
	var address netip.Addr
	if family == darwinAFInet {
		if vflag != 1 {
			return SocketFDObservation{}, ErrListenerInventoryInvalid
		}
		address = netip.AddrFrom4([4]byte(body[addressOffset+12 : addressOffset+16]))
	} else {
		if vflag&2 == 0 || vflag&^byte(3) != 0 {
			return SocketFDObservation{}, ErrListenerInventoryInvalid
		}
		familyName = "IPV6"
		address = netip.AddrFrom16([16]byte(body[addressOffset : addressOffset+16]))
	}
	observation := SocketFDObservation{
		FD: fd, Family: familyName, Transport: transport, SocketType: typeName,
		State: state, LocalAddress: address.String(), LocalPort: localPort,
	}
	if err := validateSocketObservations([]SocketFDObservation{observation}); err != nil {
		return SocketFDObservation{}, err
	}
	return observation, nil
}

func inspectKernelSocketInventory(pid int32) (kernelSocketInventory, error) {
	fds, err := procPIDListSocketFDs(pid)
	if err != nil {
		return kernelSocketInventory{}, err
	}
	observations := make([]SocketFDObservation, 0, len(fds))
	for _, fd := range fds {
		observation, err := procPIDSocketFDInfo(pid, fd)
		if err != nil {
			return kernelSocketInventory{}, err
		}
		observations = append(observations, observation)
	}
	if err := validateSocketObservations(observations); err != nil {
		return kernelSocketInventory{}, err
	}
	return kernelSocketInventory{sockets: observations}, nil
}
