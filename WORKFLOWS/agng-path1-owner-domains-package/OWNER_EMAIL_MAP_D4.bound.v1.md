---
schemaVersion: "1.5.0"
documentClass: OWNER_EMAIL_MAP_D4_BOUND
version: "1.5.0"
status: BOUND — D2/D3 SHARE ONE IDENTITY; OWNER-ACCEPTED MIGRATE PENDING
authority: Owner, 2026-08-24 ~20:03, ~20:07, ~20:14, ~20:15, ~20:16 and ~20:20 ET
boundBy: A0, pane A13C28C4, attested seq 5077
ownerReceipt: .agng/owner/OWNER_EMAIL_MAP_D4.20260824.v1.md
liftsDefer: D4_CONFIRMATION_CONTACT_NAMING
doesNotLift: D4_MAILBOX_CONTROL, D1_INDEPENDENCE, D4_HOST, PATH1_EXECUTE
---

# D4 confirmation contacts — bound map

Owner named four confirmation contacts, one per failure domain. This document
binds the map. **It binds names, and for three of the four it binds an intended
state rather than a live one.**

## The map

| domain | failure domain | named contact | live site identity |
|---|---|---|---|
| **D1** | Owner local host | `edgar.delacruz.1588@gmail.com` | contact — no provider site |
| **D2** | Vultr Atlanta | `RexDaimon69@gmail.com` — **UNBOUND** | **Google OAuth `de0la0cruz@gmail.com`** — site email locked |
| **D3** | Akamai Linode Chicago | `Edgar.wholestead@gmail.com` — **UNBOUND** | **Google OAuth `de0la0cruz@gmail.com`** — same identity as D2 |
| **D4** | Hetzner Cloud — **host none** | `andrewdonovan509@gmail.com` | **NO — target, pending Relay** |

Verified by A0 at bind time: receipt present, all four evidence files present,
each carrying the address named for its domain — 4/4 cross-check PASS. A0 did
**not** log into any provider, open any mailbox, or send any message.

**Only D4 is still a pending Relay update.** D1 is a *contact*. **D2 and D3 are
both UNBOUND and both authenticate as the same Google account.** Hetzner (D4)
remains pending. Any check that reads this map as current provider state will be
wrong for D4 and permanently wrong for D2 and D3.

## D2 and D3 are one failure domain, not two — the quorum premise is broken

Owner, 2026-08-24 ~20:15 ET: *"Owner used the same Google Gmail method for
Linode, so Domain 3 live login is that Google, not Edgar.wholestead@gmail.com."*

**Vultr Atlanta and Linode Chicago both authenticate as
`de0la0cruz@gmail.com`.** Two different providers, two different cities, one
identity. `RexDaimon69@gmail.com` and `Edgar.wholestead@gmail.com` are both
named and both **UNBOUND**.

### Why this breaks `n=4 / f=1` rather than merely weakening it

The four-domain design exists to tolerate **one** failure. A compromise or loss of
`de0la0cruz@gmail.com` takes **D2 and D3 simultaneously** — a single event
producing two domain failures at once. That is `f=2` from one cause, and the
design tolerates `f=1`.

Compounding it, per the M4 recovery work, that Google account is the same identity
as the Owner's **main iCloud**. The blast radius of one Apple-or-Google identity
event therefore covers both hosted, independently-provisioned domains.

**Stated plainly: geographic and vendor diversity across D2 and D3 buys nothing
against the failure mode that actually threatens them, because they share the
single credential that gates both.** Different datacenters do not help when one
login opens both.

### Current independent-domain count: zero verified

| domain | hosted | independent identity | notes |
|---|---|---|---|
| D1 Local | yes | **no** | admin boundary shared with policy quorum |
| D2 Vultr | yes | **no** | `de0la0cruz@gmail.com` |
| D3 Linode | yes | **no** | `de0la0cruz@gmail.com` — *same as D2* |
| D4 Hetzner | **no** | n/a | no project, no server |

**No domain currently satisfies both conditions.** This is not a naming gap that
Relay can close; the named contacts are unbound at D2 and D3 by provider design,
and the Owner has refused new accounts. It is a standing structural blocker on any
Path-1 step whose predicate is four independent domains, and A0 records it as such
rather than as a pending task.

### RESOLVED IN PRINCIPLE — Owner accepted a migrate, 2026-08-24 ~20:16 ET

Packet: `.agng/owner/OWNER_D4_ACCOUNT_MIGRATE.20260824.v1.md`. The Owner accepted
an account migrate that separates D2 and D3 onto their named Googles. **This
closes the shared-identity finding above once completed, and not before.**

**The purchase HOLD lift is narrow.** It covers *new provider accounts on the
named D4 Googles*, and only *after the live hosts are copied*. It lifts nothing
else: chain start, signing, broadcast, validator admit, Netlify, Cosmos, Supabase
unpark and new canon all remain forbidden.

**REVISED 2026-08-24 ~20:20 ET. D2 and D3 now follow DIFFERENT orders. Do not
apply one domain's order to the other.**

### D2 Vultr — teardown FIRST (revised)

Owner reason: hourly charges. **Atlanta `66.42.90.166` comes down BEFORE the Rex
account exists.**

1. Close the old Vultr account and bring `66.42.90.166` down.
2. Create the new Vultr on `RexDaimon69@gmail.com`.
3. Rebuild an equivalent hardened host. **Expect a new IP.**
4. Rewrite the D2 coordinates in the rewrite-set specs.

### D3 Linode — stay-up, UNCHANGED

The original order still stands for D3. **Instance `102742618` stays up.**

1. Keep the old Linode account and host **up**.
2. Create the new Linode on `Edgar.wholestead@gmail.com`.
3. Rebuild an equivalent hardened host. Expect a new instance ID.
4. Rewrite the D3 coordinates.
5. **Only then** destroy `102742618` and close the old account.

### D4 Hetzner

New account **only if** the existing one is also `de0la0cruz`. That read is still
pending. No host exists to copy.

### Accepted tradeoff on D2, recorded not disputed

A0 previously recorded teardown-before-rebuild as an outage risk. **The Owner has
revised the order with a stated reason (hourly charges) and that decision
stands.** Recording the consequence so it is chosen rather than discovered:

- Between step 1 and step 3, **D2 has no host**. The live domain count drops to
  D1 and D3 only, with D2 and D4 both hostless.
- The 136 files pinning `66.42.90.166` become **dangling references** for the
  duration of the gap, not merely stale. Anything that resolves live D2 state
  during the window fails rather than returning old data.
- Path-1 is prepare-only throughout, so no chain, validator or broadcast step
  depends on D2 during the gap. **The gap is survivable precisely because Path-1
  is not executing.**

**Live hosts of record** (do not treat as disposable until step 5):

| domain | host | state |
|---|---|---|
| D2 Vultr Atlanta | Ubuntu 24.04, `66.42.90.166` | hardened, **no chain** |
| D3 Linode Chicago | instance `102742618`, Ubuntu 24.04, 4 GB / 2 CPU, dedicated admin key | hardened, **no chain** |
| D4 Hetzner | none — MFA on existing account, no project, no server | pending read |

### Step 4 scope, measured — and the trap in it

A0 enumerated every artifact pinning the old coordinates, prepare-only, no
provider contact:

- **138 files** reference `66.42.90.166` or `102742618` (136 and 48 respectively,
  overlapping).
- Of those, **84 carry a `.sha256` sidecar** and **54 do not**.

**The 84 sidecarred files must NOT be bulk-rewritten.** They are sealed receipts,
published artifacts and stage records whose digests are their evidentiary value.
Rewriting one silently invalidates its sidecar and destroys the record of what was
true when it was sealed. A sealed receipt naming `66.42.90.166` is not stale — it
is **correct history**.

Step 4 therefore splits, and the split is not optional:

- **Rewrite** — live specs, manifests and generated node config that must resolve
  to a working host (`manifests/path1-network.v1.json` and `.v2.json`,
  `path1-node/generated`, `path1-node/operator-public`, and the unsidecarred
  Path-1 runtime files).
- **Preserve, and supersede rather than edit** — every sidecarred artifact. A new
  document records the new coordinates and points back; the old one keeps its
  digest.

A worklist of both sets is held at
`scratchpad/d4_pins.txt`. **A0 has rewritten nothing** — the migrate has not
reached step 3, and there are no new coordinates to write yet.

### Capture the Atlanta hardening BEFORE it is destroyed — measured gap

A0 checked, prepare-only, whether the D2 hardening is reproducible from the repo
if the host is gone. **It is not fully captured.**

`evidence/domain2_spec.md` records hardening as a *property*, not a procedure —
*"Ubuntu 24.04 at `66.42.90.166` (Atlanta), hardened without any chain runtime"* —
and names prohibitions rather than settings. Scanning every artifact that
references the host for concrete configuration:

| setting | recorded anywhere? |
|---|---|
| `PasswordAuthentication` | present |
| `AllowUsers` | present |
| `PermitRootLogin` | **absent** |
| `sshd_config` | **absent** |
| `ufw` | **absent** |
| `fail2ban` | **absent** |
| ssh port | **absent** |

**Once `66.42.90.166` is destroyed, the only authoritative instance of its
hardened configuration is destroyed with it.** The step-3 rebuild would then be a
reconstruction from an incomplete description, and "equivalent hardened host"
would not be verifiable against anything.

**Recommendation, for Owner or Relay on the console, before step 1:** capture
`sshd_config`, the firewall rule set, installed hardening packages and the
authorized-key set from `66.42.90.166` into the package as a reproducible spec.
This costs one session on a host that is being closed for hourly charges anyway,
and it is the difference between rebuilding *to spec* and rebuilding *from
memory*. **A0 cannot do it — it requires a provider/host login.** Declining is the
Owner's call; the gap is recorded either way.

**A0 takes no action on the migrate itself.** It requires provider logins and
account creation, neither of which A0 may perform. Owner and Relay on the
consoles.

## D2 Vultr — the target is unreachable, not pending

Owner, 2026-08-24 ~20:14 ET: **Vultr's live identity is Google OAuth
`de0la0cruz@gmail.com`, and the site email field is locked.** The named Domain 2
contact `RexDaimon69@gmail.com` **remains UNBOUND** and cannot be bound by editing
an email field, because Vultr does not have an editable site email on this
account — identity is whatever Google account authenticates.

A new Vultr account is **refused**, on two independent grounds the Owner states:
purchase is on the standing HOLD list, **and** a new account *does not remount
Domain 2 Atlanta*. The existing Atlanta host stays tied to the existing Google
identity. So this is not a task waiting on Relay; it is a **structural
divergence** that persists until an account migration the Owner has declined.

### Two consequences, stated plainly

**1. Proving control of Rex would not prove control of D2.** The
mailbox-control challenge, when it runs, tests the named contact. For D2 the
named contact and the authenticating identity are *different objects*. A passing
challenge on `RexDaimon69@gmail.com` establishes nothing about who can log into
Vultr Atlanta. **D2's confirmation channel and D2's auth channel must be assessed
separately, and only the auth channel gates access.**

**2. D2 is not independent of the Owner's primary identity.**
`de0la0cruz@gmail.com` is the Owner's main Google account and — per the M4
recovery work — the same identity as the main iCloud. D2 therefore shares a
failure domain with the Owner's primary account, in the same way D1 shares an
administration boundary with the policy quorum.

D3 was briefly assessed as the one possibly-independent domain. **The
2026-08-24 ~20:15 Owner fact removes that**: D3 authenticates as the same Google
account as D2. See the section above for the corrected count.

## Owner-stated recovery posture — document facts, not console-verified

The receipt records, and explicitly labels as *"document, not yet
console-verified"*:

- Each of the four accounts is **unlinked from phone and from any other email**.
- Each account is **two-factor authenticated by a physical hardware key**.

A0 has not verified either and cannot: verification requires a provider login,
which A0 is forbidden to perform. **These are carried as Owner assertions, not as
evidence**, and must not be cited as verified until a console check by Owner or
Relay records otherwise.

### The consequence that follows from those two facts together

No phone recovery, no secondary email recovery, and hardware-key 2FA means **there
is no remaining recovery path except the key itself**. That is the correct
outcome for the M4 exposure — the exposure is genuinely closed — but it converts
each account into a single point of failure: **losing that domain's key locks the
account permanently, with no provider-side recovery to fall back on.**

**Recommendation, for the Owner to accept or decline:** enroll a *second* hardware
key on each of the four accounts and store it separately. Four accounts with one
key each is `f=0` on key loss; four accounts with two keys each preserves the
independence that made the four-domain design worth building. This is a
recommendation only — A0 does not touch keys, passwords, or provider logins, and
takes no action on it.

## What this map does NOT establish

**1. Mailbox control is unproven.** The mailbox-control challenge has **not been
run**. A named address is a claim about who *should* receive confirmation, not a
demonstration that anyone *can*.

**2. D1 independence is still NOT SATISFIED.** D1 is the Owner's desktop and
shares an administration boundary with the policy quorum. That is topology, not
contact routing. A distinct mailbox does not separate an administration boundary,
and neither do hardware keys.

**3. D4 has no host.** Hetzner has no project and no server. A confirmation
contact for a domain with no host confirms nothing operational, and provisioning
one is a purchase — on the standing HOLD list.

**4. `n=4 / f=1` is not met, and the shortfall is larger than one domain.** Four
named contacts do not make four independent domains. Counting only what evidence
supports as of 2026-08-24:

See *"Current independent-domain count: zero verified"* above. **No domain
currently satisfies both hosted and independently-identified.** `n=4 / f=1`
requires four, and one identity event takes two domains at once. **This map must
not be read as closing that gap.**

**5. The hard-pen roster remains blank**, and no roster seal follows from this.

## Relationship to the closed `contact` field

P0's `contact` field was closed at `pub_c2b652aa2f1b4c329595c3152b36d003` on
two-root quorum and is **not** reopened here. Different objects: that field is P0
domain contact evidence; this map names per-domain *confirmation* addresses. Still
empty on all four domains and unchanged by this map: **cost** and
**availability**. D1's accountable operator remains not Owner-confirmed.

## Handling

These are contact addresses, not credentials. They already appear in the Owner
receipt and the four evidence files. No lane may send them to any service, use
them to attempt a login, or submit them to a provider form. **Owner and Relay
only on the consoles.** A0 stays in the loop and does not log in.

## Carried constraints

Path-1 remains **prepare-only**. No provider login, no purchase, no chain start,
no validator start, no broadcast, no gate flip, no Netlify, no Supabase unpark,
no new-canon promote, no hard-pen roster seal. No remint. Series 3.1 stays with
A0; 3.2 is not opened.
