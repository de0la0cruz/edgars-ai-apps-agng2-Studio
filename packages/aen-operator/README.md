# AEN operator boundary (source candidate)

This package is a fail-closed source boundary. It now contains the point-of-use A2 materializer,
activation journal, provision-receipt binder, inherited-channel supervisor, fixed observed
controller, and pure receipt-auditor source. The controller is the sole package-root runtime entry:
it accepts no URL, transport, observer, PID, or process hook. It derives one private live-session
capability only after both executable attestations and the first authenticated runtime `BEGIN`,
collects two distinct ordered exact-process listener inventories around fixed loopback RPC/finality
evidence, and then owns the FD4 stop through proved child death. Each native observation is bound to
a fresh collector-minted invocation identity; the fixed transcript binds both invocation identities
and rejects a retained snapshot relabeled at another finalized height. The auditor remains internal
and no runtime-acceptance record exists yet.

- Signer leases, the chained journal, transition WAL, and consumed-fence authority live under a
  separate `authorityRoot`. That root is identity-bound and must be excluded from every node-state
  and validator-key backup. A state restore must reuse the one authoritative registry; copying it
  creates no supported authority.
- The registry durably pins its minimum signer-staleness interval, and every later operation rejects
  caller policy drift. Production process identities derive their opaque host identity from local OS
  data; no caller may select the host identity used by takeover or recovery checks.
- The signer key fingerprint accepts exactly one 32-byte Ed25519 consensus public key and uses the
  same domain-separated length-framed SHA-256 algorithm and cross-language vector as the Go genesis
  commitment. The inherited supervisor copies that exact fingerprint and the candidate/source/binary
  identities into the activation capsule; the Go runtime binder rederives and compares the
  provision-derived runtime identity before any authorized start.
- Recovery uses one durable, operation-scoped claim. Initial claim creation serializes concurrent
  recovery and a successful recovery retains the winning actor and reason as a completed receipt.
  An orphaned ACTIVE claim is never replaced automatically: Node pathname unlink-and-recreate is
  not a kernel-exclusive ownership transfer. Keep the authority root offline and non-signing while
  an operator manually reconciles the exact claim and transition.
- Files are owner-only, no-follow, single-link, descriptor-checked, and file and parent-directory
  fsync is required. Node.js has no portable `openat`/`renameat` interface, so parent-path lookup is
  rechecked before and after each operation but is not claimed kernel-atomic against a same-uid
  adversary. The Go node therefore accepts signing authority only through its existing inherited
  FD3/FD4/FD6 v2 protocol; the source supervisor bridges that registry authority from an authentic,
  byte-stable A2 materialization and exact consumed activation claim. FD6 carries one canonical
  stopped-evidence frame and its hash-bound supervisor acknowledgment before clean child exit.
- Production signer ownership derives host and process-start identifiers from fixed local OS
  sources. The host source is `IOPlatformUUID` on macOS or `/etc/machine-id` on Linux; the process
  source is `/bin/ps -o lstart=` on macOS or boot ID plus `/proc/<pid>/stat` start ticks on Linux.
  Raw host and process-start source values are hashed; the numeric PID remains explicit. Linux boot
  ID/start ticks distinguish PID reuse. On Darwin, the supervisor copies the exact A2-bound `aend`
  and `aen-process-probe` bytes into separate random owner-private `0500` snapshots. The probe binds
  the spawned PID, parent, UIDs, microsecond start time, executable vnode metadata, and executable
  SHA-256 before nonce consumption and again afterward. The canonical receipts must match exactly.
  The supervisor then sends the FD3 capsule while both owner-private launch paths remain available;
  the first authenticated `BEGIN` proves that the exact child parsed the capsule and initialized its
  runtime. Only then are both exact paths unlinked, strictly before signer authority or `GRANTED`.
  The closed receipt keeps both proof digests and remains nonauthorizing.
- Darwin cannot execute Mach-O through `/dev/fd`, so a retained pathname is unavoidable until those
  two kernel proofs complete. Descriptor/path identity is rechecked at every helper launch and any
  substitution blocks cleanup explicitly, but this is not a claim of kernel-atomic exclusion against
  an already-compromised same-UID process. The helper and node are bounded and reaped exactly; an
  unproved child death is `BLOCKED_CRITICAL_RETAINED_CHILD`, never a successful close.
- Journal sequence and its hash chain remain the semantic order. Persisted event timestamps are
  clamped to the preceding event timestamp when the wall clock moves backward, so a rollback cannot
  make a durably applied authority transition permanently unparsable.
- The fixed controller now observes actual PID/fd listeners, literal loopback routes, consecutive
  finalized blocks, the authenticated STOPPED checkpoint, and exact child death. Backup/restore,
  restart continuity, and runtime acceptance remain separate uncompleted gates.
- `cmd/aend` must remain blocked until the complete candidate is committed and release-verified and
  the controller internally composes the supervisor with trusted process identity, actual listener
  and literal-route inventory, finalized-block readback, and an executable offline backup/restore
  rehearsal against those exact committed bytes. The pure auditor can reject inconsistent receipts;
  it cannot create or authenticate those observations by itself.

Test-only signer clocks, injected identity probes, and crash checkpoints are isolated in
`src/signer-lease-test-seam.ts`; they are not exported by the package entrypoint.
