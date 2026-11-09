# Recovery and successor rules

Recovery is fail-closed. Never overwrite evidence, delete a contradictory decision, loosen permissions to regain liveness, or reuse an approval under new bytes, task, fence, target, key, or epoch.

Nothing in recovery is automatic trust rotation. A timer, key age, process restart, package update, failed probe, or detected drift may close the bridge but may not generate, install, or trust a successor key. Every trust/key successor requires explicit Owner review and the applicable human root ceremony.

## Typed conditions

### Package or installed-source mismatch

Stop gateway and C0 admission. Preserve manifest and diagnostics. Rebuild a new immutable candidate, repeat three-root audit, and obtain a new Owner/root seal. Do not edit root trust to fit altered bytes.

### Root trust absent or mismatched

Return `GATEWAY_TRUST_BOUNDARY_UNAVAILABLE` or the exact binding failure. Root stage receipt is insufficient. Complete/repeat the probe and final-seal ceremony with a successor trust record.

### Split-spool permission drift

Stop both writer paths and preserve affected directories. Re-run ownership/mode/no-symlink inspection and both negative-write probes under human root supervision. Any unexpected write ability is a security incident; rotate the gateway decision key before reopening.

### Incomplete request commit

A request without its commit marker/ready evidence is not consumable. Preserve it for audit; C0 may open a new request ID only after verifying no decision exists for the old one.

### Incomplete decision claim

If the gateway claim directory exists but no verifiable decision closes, quarantine the request. Do not remove the claim to force a retry. An operator must reconcile whether any decision committed and create a successor request if lawful.

### Signature, owner, mode, digest, or `.ready` mismatch

Quarantine and stop admission. Never copy the decision into a C0-owned location and trust it there. Investigate gateway account/key compromise and filesystem tampering.

### Expiry or divergent replay

Expiry is final for that request ID. Identical replay is idempotent observation. Divergent replay is rejected and investigated. A new intent requires a new request ID, nonce, current AEN context, and Owner response.

### Tailnet, OpenSSH, host-key, or Pushover failure

Leave requests pending until server expiry or close them through a separately specified local recovery path; do not fall back to public IP, password SSH, an unrestricted key, another host, or another worktree. Restore the intended path and repeat the negative probes before reopening.

### Gateway decision-key compromise

Disable the authorized key and forced command, stop admission, quarantine pending requests, preserve signed history, generate a new gateway key under root stage, repeat network probes, and seal a successor root trust. Old signatures remain provenance but cannot authorize current work.

### Bridge client-key or iPhone compromise

Remove the exact authorized key, revoke the tailnet device/identity as appropriate, quarantine pending requests, and repeat bridge-key, source-address, device, and root-trust binding ceremony.

### AEN epoch/fence/task drift

Do not admit. Obtain fresh `aen_status`; acquire and accept a new exact custody token if authorized. Never alter the operation-context artifact or package configuration to make stale authority appear current.

### Possibly dispatched external effect

Record `UNKNOWN`, preserve its quarantine and consumed one-shot identity, stop retries, and open a read-only reconciliation work order. Timeout, phone decision, process exit, task revocation, or lease expiry never establishes noncommit. Resolve only through independent external readback to `KNOWN_NONCOMMIT` or `COMMITTED`.

## Recovery terminal

Reopening requires new current evidence for every boundary affected. A repaired host path is not `LIVE_SMOKE_GREEN` until all relevant positive and negative probes pass again; it never automatically restores E4 or any external surface permit.
