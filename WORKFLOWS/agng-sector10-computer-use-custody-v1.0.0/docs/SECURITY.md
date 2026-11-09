# Security and threat model

## Assets

- AEN root identity, task custody and Owner predicates;
- live Agentastic terminals and provider sessions;
- worktree source, Git refs/index and local databases;
- GUI focus, Owner physical input and clipboard content;
- TCC grants and the stable actuator identity;
- Sector 10 signing keys, journal, fences and idempotency state;
- external-effect one-shots and target readback; and
- secrets present elsewhere on the host.

## Adversaries and failures

The design addresses accidental or compromised peer messages, stale roots,
duplicate delivery, same-terminal writers, focus theft, clipboard races,
crashes, replay, journal damage, confused-deputy TCC use, overly broad helper
arguments, and false completion. Same-UID hostile code remains a boundary
limitation: it may access same-user files or bypass cooperative wrappers unless
all direct paths are removed. Sector 10 reports that truth rather than claiming
hard isolation.

## Security controls

- exact host/worktree/endpoint binding with fresh AEN readback;
- strict schemas with unknown-field rejection;
- signed commands, key IDs and replay-safe canonical bytes;
- mode-0700 state and key directories; mode-0600 Unix socket and private keys;
- `lstat`/realpath/no-symlink checks on state and worktree boundaries;
- atomic complete-set CAS and unpredictable fences;
- bounded TTL, hard deadline, queue capacity and root aggregate capacity;
- typed operation allowlist; no free-form shell/AppleScript/URL execution;
- stable minimal TCC actuator separated from the broker;
- focus fingerprints, synthetic-event tags and Owner-input abort;
- independent poststate readback and unknown-effect quarantine;
- append-only hash-chained WRITE_FORWARD journal with independent anchoring;
- content digests instead of clipboard or prompt-carried bulk state; and
- candidate/active config separation so package bytes cannot self-activate.

W3's ad-hoc code signature gives the locally built actuator a deterministic
identifier and verifiable sealed bytes; it is not Apple notarization, a
Developer ID publisher assertion, or authority to execute. The materializer
binds source inventory, toolchain/architecture/build input, executable digest,
strict codesign readback, no-clobber version/stable paths and the claimed AEN
admission capsule. That unsigned same-UID capsule is labeled
`CLAIMED_AEN_CONTEXT_OWNER_PROMPT_BOUND_NOT_CRYPTOGRAPHICALLY_VERIFIED`; only
the authenticated Owner prompt plus independent live AEN readback makes it
usable. C0/A0 still verify source provenance, and TCC plus live execution
remain separate Owner/runtime gates.

## Signing-key lifecycle

Candidate files contain no private or public runtime key that can act, while
their policy already requires signed commands. Candidate mode cannot grant an
executable lease; the active loader refuses activation until all root public
keys are present. After exact install custody, each authenticated root runs
`generate-root-attestation` to create and attest a fresh local Ed25519 key.
An interrupted invocation may resume only from its exact private
`.ceremony-intent.v1.json` and matching private key, deriving and verifying
missing public outputs; divergent intent, orphan outputs, or general key import
remain parked. G0 never generates or reads sibling private keys. Private keys
stay outside Git and WORKFLOWS, are never printed or transported, and use the
narrowest file permissions supported. Public keys and key IDs enter the
compiled ACTIVE registry through append-only records. Rotation creates
successor keys and an
overlap/revocation receipt; it never rewrites old signatures. A lost or
possibly disclosed key parks mutation until rotation and journal review.

Command signatures prove byte integrity and possession of a configured key.
Because all three root processes and the procedural Owner-key files are under
one macOS UID, mode 0600 and machine-task scopes are cooperative custody, not
technical sibling-root or human-only isolation. A signature alone cannot prove
which AEN office or human process used the key. Root identity, office
independence, task custody and Owner identity therefore require authenticated
AEN/Owner-channel readback. Any same-UID key-read or direct-actuator bypass
keeps the affected resource at `COOPERATIVE_FENCED`; `MEDIATED` requires A0 to
prove that each named bypass is absent, for example under a future distinct OS
user, Keychain user-presence, Secure Enclave/HSM, or equivalent boundary.

## Input validation

Reject:

- noncanonical JSON, duplicate keys, unknown fields, malformed Unicode, NaN or
  unsafe integers;
- relative, symlinked, non-normalized or out-of-worktree paths;
- wildcard/unregistered dynamic resource claims;
- unknown roots/endpoints/modes/resources/operation primitives;
- TTL beyond policy, expired hard deadline, excess resource count or queue
  capacity;
- stale AEN epoch/fence, stale Sector 10 fence, consumed idempotency key;
- secret-like values in summary, body, clipboard or evidence metadata; and
- free-form commands, environment assignments, shell metacharacters, AppleScript
  source, executable URLs, or peer-selected executable paths.

Do not “sanitize and continue” an authority-bearing record. Quarantine or
reject exact bytes and require a successor request.

## Audit privacy

Default logs do not capture stdin keystrokes, raw terminal scrollback,
clipboard payloads, screen pixels, hidden reasoning, environment values or
secrets. Do not use `script -k`. Record command class and digest, resource,
actor, timestamps, state/fence, result code and redacted diagnostic. A0 audits
secret absence using patterns and source flow without printing matches.

## Network

The core broker and actuator require no network listener and use no TCP port.
Their Unix sockets bind under the exact state root. Sector 9 and provider CLIs
retain their separately governed networking. Sector 10 does not install a
proxy, change DNS, modify `pf`, scan LAN, or access cloud metadata.

If a later work order requires egress enforcement, use a separately researched
Network Extension or VM/proxy design with IP/service-identity behavior,
recovery, DNS/CDN changes, updates and Owner access accounted for. A handful of
hostnames in an ad-hoc `pf.conf` is not adopted here.

## Prohibited defaults

- root daemon, sudo loop, setuid helper or Full Disk Access;
- TCC database edit/reset or MDM payload creation;
- SIP reduction, DTrace system-wide surveillance or EndpointSecurity install;
- direct raw Agentastic socket writes;
- Redis/PubSub/clipboard/file arrival as authority;
- restricted-shell or regex blacklist represented as confinement;
- forced `git reset`, automatic broad commit, or deletion of an existing
  worktree/process/log;
- broad `kill`/`pkill`, arbitrary AppleScript or shell from peer content;
- new provider session or auto-approve mode;
- automatic Cosmos/Supabase/Netlify/provider/account effect; and
- declaration of immutable logs or hard isolation under one UID.

## Verification obligations

A0 must attempt bypasses and verify the weakest actual enforcement label for
each resource. C0 verifies source-to-operation correspondence and integration
call sites. G0 verifies path ownership, launchd/service identity, current
console session, TCC identity, runtime lifecycle and recovery. No root may be
the sole verifier of its own install/action/result.
