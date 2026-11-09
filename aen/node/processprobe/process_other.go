//go:build !darwin

package processprobe

func inspectKernelProcess(_ int32) (kernelIdentity, error) {
	return kernelIdentity{}, ErrUnsupportedPlatform
}

func inspectKernelExecutable(_ int32) (kernelExecutableIdentity, error) {
	return kernelExecutableIdentity{}, ErrUnsupportedPlatform
}

func inspectKernelSocketInventory(_ int32) (kernelSocketInventory, error) {
	return kernelSocketInventory{}, ErrUnsupportedPlatform
}
