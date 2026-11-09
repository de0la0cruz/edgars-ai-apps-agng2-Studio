# Primary research sources and derived decisions

Accessed 2026-08-30. Primary vendor/specification sources are authoritative for
their documented behavior. Statements about what an API does *not* provide are
architectural inferences from its published surface and are labeled here.

## Apple Secure Enclave and keys

- [Apple Platform Security — The Secure Enclave](https://support.apple.com/guide/security/the-secure-enclave-sec59b0b31ff/web):
  Apple-silicon Macs include the dedicated Secure Enclave subsystem, protected
  memory, secure boot, random-number generation, and cryptographic engines.
- [Protecting keys with the Secure Enclave](https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave)
  and [`kSecAttrTokenIDSecureEnclave`](https://developer.apple.com/documentation/security/ksecattrtokenidsecureenclave):
  application-facing generation and use of Secure-Enclave-backed keys.
- [`SecureEnclave.P256`](https://developer.apple.com/documentation/cryptokit/secureenclave/p256)
  and [P-256 signing](https://developer.apple.com/documentation/cryptokit/secureenclave/p256/signing/privatekey/signature%28for%3A%29-3xogs):
  the documented CryptoKit Secure Enclave signing family.
- [`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`](https://developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly):
  background-compatible Keychain accessibility after the first unlock and
  until restart, without migration to another device.

**Derived boundary:** These APIs expose protected key operations. They do not
expose an API that loads arbitrary third-party agent code or agent memory into
SEP execution. Sector 14 therefore calls the key operation hardware-bound and
does not call the agent process a hardware enclave.

## Apple time, virtualization, and service supervision

- [`mach_continuous_time`](https://developer.apple.com/documentation/kernel/1646199-mach_continuous_time):
  monotonic tick counter that includes time while the system sleeps.
- [Arm `CNTVCT_EL0`](https://developer.arm.com/documentation/ddi0601/2025-06/AArch64-Registers/CNTVCT-EL0--Counter-timer-Virtual-Count-Register)
  and [Arm `CNTVOFF_EL2`](https://developer.arm.com/documentation/ddi0595/2020-12/AArch64-Registers/CNTVOFF-EL2--Counter-timer-Virtual-Offset-register):
  the virtual counter is offset under EL2 control; a guest reading it cannot
  treat it as a trust root against its hypervisor.
- [Apple Virtualization framework](https://developer.apple.com/documentation/virtualization)
  and [`VZVirtualMachine`](https://developer.apple.com/documentation/virtualization/vzvirtualmachine):
  creating and managing same-architecture VMs.
- [Creating Launch Daemons and Agents](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)
  and [`SMAppService`](https://developer.apple.com/documentation/servicemanagement/smappservice):
  process supervision and modern service registration.
- [TN3127 — Inside Code Signing: Requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements):
  macOS code requirements and designated requirements used to reason about
  code identity. Sector 14 binds both raw Node executable bytes and the
  observed requirement digest; neither alone proves runtime correctness.

**Derived boundary:** The continuous counter is an elapsed-time observation,
not a cryptographic clock or job scheduler. Virtualization.framework's
documented surface does not promise encrypted or remotely attested guest memory
hidden from macOS. Sector 14 uses launchd plus a self-loop for automation and
does not call a VM a confidential enclave.

## Apple device posture

- [Managed Device Attestation](https://support.apple.com/guide/security/managed-device-attestation-sec8a37b4cb2/web)
  and [Attestation process security](https://support.apple.com/guide/security/attestation-process-security-sec97eb9e2f2/web):
  MDM/ACME-initiated Apple-server attestations can carry device and security
  posture such as SIP, secure boot, OS/sepOS, and freshness evidence.
- [Volume encryption with FileVault](https://support.apple.com/guide/security/volume-encryption-with-filevault-sec4c6dc1b6e/web):
  Apple-silicon FileVault key handling and hardware binding.
- [Operating system integrity](https://support.apple.com/guide/security/operating-system-integrity-sec8b776536b/web):
  Apple's system integrity model.

Managed Device Attestation is not assumed: it requires a managed deployment and
Apple service/backend validation, and it is not an arbitrary local payload
signer.

## Docker Desktop

- [Docker Desktop Mac permission and security model](https://docs.docker.com/desktop/setup/install/mac-permission-requirements/):
  containers and daemon run in a Linux VM; container root is not host root;
  Enhanced Container Isolation is a separate Business feature.
- [Docker Desktop settings](https://docs.docker.com/desktop/settings-and-maintenance/settings/):
  VM CPU/memory settings, Resource Saver, file sharing, and network controls.
- [`docker container run`](https://docs.docker.com/reference/cli/docker/container/run/),
  [resource constraints](https://docs.docker.com/engine/containers/resource_constraints/),
  and [none network driver](https://docs.docker.com/engine/network/drivers/none/):
  read-only root, capability/no-new-privileges/resource controls and network
  isolation.

Docker warns through its runtime model that Docker-socket access is powerful.
Sector 14 never mounts it into the verifier.

## SQLite custody semantics

- [SQLite PRAGMA documentation](https://www.sqlite.org/pragma.html), including
  [`foreign_keys`](https://www.sqlite.org/pragma.html#pragma_foreign_keys) and
  [`recursive_triggers`](https://www.sqlite.org/pragma.html#pragma_recursive_triggers),
  [`journal_mode`](https://www.sqlite.org/pragma.html#pragma_journal_mode),
  [`synchronous`](https://www.sqlite.org/pragma.html#pragma_synchronous), and
  [`busy_timeout`](https://www.sqlite.org/pragma.html#pragma_busy_timeout):
  pragmas are connection-local controls; querying a boolean pragma returns a
  numeric value, and `foreign_keys` cannot be changed while a transaction or
  savepoint is pending.
- [SQLite write-ahead logging](https://www.sqlite.org/wal.html): WAL changes
  concurrency and durability behavior and persists for the database until
  changed; each Sector 14 connection still verifies its observed mode.
- [SQLite ON CONFLICT](https://www.sqlite.org/lang_conflict.html) and
  [UPSERT](https://www.sqlite.org/lang_upsert.html): `REPLACE` may delete the
  conflicting row before inserting, while `DO UPDATE` mutates an existing row.

Sector 14 therefore establishes and reads back all five required settings
before preparing statements on every connection, reverifies the exact guard at
each constitutional transaction, and forbids replace/mutating-upsert forms on
its append-only constitutional tables.

## Cosmos SDK and CometBFT

- [Cosmos SDK transaction operations](https://docs.cosmos.network/sdk/v0.53/user/run-node/txs):
  generation, signing, encoding, and broadcasting are distinct; sync broadcast
  waits for CheckTx, not finality.
- [Cosmos SDK transaction lifecycle](https://docs.cosmos.network/sdk/v0.53/learn/beginner/tx-lifecycle):
  CheckTx/mempool, execution, commitment, and greater-than-two-thirds voting
  power.
- [CometBFT light-client specification](https://github.com/cometbft/cometbft/blob/main/spec/light-client/README.md):
  trusted headers/validator sets, signed-header verification, and conflict
  detection.
- [CometBFT core data structures](https://github.com/cometbft/cometbft/blob/main/spec/core/data_structures.md)
  and [ABCI application requirements](https://github.com/cometbft/cometbft/blob/main/spec/abci/abci%2B%2B_app_requirements.md):
  AppHash and application-state commitments.

Sector 14 therefore keeps the local SEP signature distinct from the Cosmos
transaction signature and requires committed execution plus state/header proof
for chain green.
