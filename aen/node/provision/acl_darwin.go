//go:build darwin

package provision

import (
	"encoding/binary"
	"os"
	"runtime"
	"unsafe"

	"golang.org/x/sys/unix"
)

const (
	darwinAttrBitMapCount       = 5
	darwinKauthFilesecMagic     = 0x012cc16d
	darwinKauthFilesecNoACL     = ^uint32(0)
	darwinKauthEntryCountOffset = 36
	darwinKauthMinimumSize      = 44
	darwinReturnedCommonOffset  = 4
	darwinACLReferenceOffset    = 24
)

type darwinAttrList struct {
	bitmapCount uint16
	reserved    uint16
	common      uint32
	volume      uint32
	directory   uint32
	file        uint32
	fork        uint32
}

// validateNoExtendedACL rejects every nontrivial Darwin ACL. POSIX mode bits
// do not describe named-user ACL grants, so an inability to inspect this
// metadata is a hard failure rather than permission to handle private keys.
func validateNoExtendedACL(file *os.File) error {
	if file == nil {
		return ErrUnsafeRoot
	}
	attributes := darwinAttrList{
		bitmapCount: darwinAttrBitMapCount,
		common:      unix.ATTR_CMN_RETURNED_ATTRS | unix.ATTR_CMN_EXTENDED_SECURITY,
	}
	buffer := make([]byte, 8192)
	_, _, errno := unix.Syscall6(
		unix.SYS_FGETATTRLIST,
		file.Fd(),
		uintptr(unsafe.Pointer(&attributes)),
		uintptr(unsafe.Pointer(&buffer[0])),
		uintptr(len(buffer)),
		0,
		0,
	)
	runtime.KeepAlive(file)
	if errno != 0 {
		return ErrUnsafeRoot
	}
	if len(buffer) < darwinACLReferenceOffset+8 {
		return ErrUnsafeRoot
	}
	total := int(binary.NativeEndian.Uint32(buffer[0:4]))
	returnedCommon := binary.NativeEndian.Uint32(buffer[darwinReturnedCommonOffset : darwinReturnedCommonOffset+4])
	if returnedCommon&unix.ATTR_CMN_EXTENDED_SECURITY == 0 {
		return nil
	}
	offset := int(int32(binary.NativeEndian.Uint32(buffer[darwinACLReferenceOffset : darwinACLReferenceOffset+4])))
	length := int(binary.NativeEndian.Uint32(buffer[darwinACLReferenceOffset+4 : darwinACLReferenceOffset+8]))
	if total < darwinACLReferenceOffset+8 || total > len(buffer) {
		return ErrUnsafeRoot
	}
	if length == 0 {
		return nil
	}
	start := darwinACLReferenceOffset + offset
	if offset < 8 || length < darwinKauthMinimumSize || start < darwinACLReferenceOffset+8 || start > total || length > total-start {
		return ErrUnsafeRoot
	}
	filesec := buffer[start : start+length]
	if binary.NativeEndian.Uint32(filesec[0:4]) != darwinKauthFilesecMagic {
		return ErrUnsafeRoot
	}
	if binary.NativeEndian.Uint32(filesec[darwinKauthEntryCountOffset:darwinKauthMinimumSize]) != darwinKauthFilesecNoACL {
		return ErrUnsafeRoot
	}
	return nil
}
