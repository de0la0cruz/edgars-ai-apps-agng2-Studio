# iOS Shortcut blueprint — `AGNG_C0_OwnerAction`

Build this Shortcut on the Owner iPhone (iCloud-synced). Name must match exactly:

```text
AGNG_C0_OwnerAction
```

Apple Shortcuts are not source-controlable as clean text; this document is the **auditable build recipe**.

## Deep-link contract (from Pushover URL)

```text
shortcuts://run-shortcut?name=AGNG_C0_OwnerAction&input=text&text=<MODE>%7C%7C<REQUEST_ID>
```

Decoded `text` payload:

```text
BINARY||C0-20260814T165300Z-a1b2c3d4
EDIT||C0-20260814T165300Z-a1b2c3d4
```

- Field 1 = `MODE` ∈ {`BINARY`, `EDIT`}
- Field 2 = `REQUEST_ID` (opaque; must match desktop folder)

Optional third field (future): `EFFECT_HINT` — ignore in v1 if absent.

## SSH target (Owner fills)

| Field | Value |
|---|---|
| Host | Desktop Tailscale IPv4 (candidate `100.85.12.105` — verify with `tailscale ip -4`) |
| User | `edgardelacruz` |
| Auth | Prefer SSH key; password allowed for first boot only |
| Working assumption | Remote home resolves `~` to `/Users/edgardelacruz` |

Bridge root on host:

```text
~/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/c0/owner-mobile-bridge
```

Per-request dir:

```text
…/owner-mobile-bridge/requests/<REQUEST_ID>/
```

Files:

| File | Role |
|---|---|
| `request.v1.json` | Read-only context (C0 wrote) |
| `prepop.v1.txt` | Optional text for EDIT mode |
| `response.v1.txt` | Owner writes via SSH |
| `status.v1.txt` | Optional mirror; may equal first field of response |

## Phase A — Unpack input

1. **Receive** Shortcut Input (Text).  
2. **Split Text** by separator `||`.  
3. Set variables:
   - `TargetMode` = item 1  
   - `RequestId` = item 2  
4. **If** `RequestId` is empty → Show Alert “Missing request id” → Stop.

## Phase B — BINARY

**If** `TargetMode` contains `BINARY` (case-sensitive preferred):

1. **Get Contents of** (optional) via SSH:
   ```bash
   head -c 800 "~/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/c0/owner-mobile-bridge/requests/$RequestId/request.v1.json"
   ```
   Show Notification with snippet (no secrets expected).

2. **Choose from Menu** — “AGNG C0 gate — $RequestId”

   | Menu item | Write to `response.v1.txt` |
   |---|---|
   | Approve (C0 only) | `APPROVED\|\|\|` |
   | Approve → route G0 (AEN/publish) | `APPROVED\|\|ROUTE:G0\|\|` |
   | Approve → route A0 (audit) | `APPROVED\|\|ROUTE:A0\|\|` |
   | Approve → route TRIAD | `APPROVED\|\|ROUTE:TRIAD\|\|` |
   | Deny | `DENIED\|\|\|` |

3. For each choice, **Run Script Over SSH**:

```bash
REQ="<RequestId variable>"
ROOT="$HOME/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/c0/owner-mobile-bridge/requests/$REQ"
# Only write if still PENDING
if [ -f "$ROOT/status.v1.txt" ] && grep -q '^PENDING' "$ROOT/status.v1.txt" 2>/dev/null; then
  printf '%s\n' 'APPROVED||ROUTE:G0||' > "$ROOT/response.v1.txt"
  printf '%s\n' 'APPROVED' > "$ROOT/status.v1.txt"
else
  # If status file missing, still allow first write if response absent
  if [ ! -f "$ROOT/response.v1.txt" ]; then
    printf '%s\n' 'APPROVED||ROUTE:G0||' > "$ROOT/response.v1.txt"
    printf '%s\n' 'APPROVED' > "$ROOT/status.v1.txt"
  fi
fi
```

Adapt the printf line per menu item. Prefer quoting RequestId via Shortcut “Shell Script” text substitution so it cannot inject newlines.

4. **Show Notification**: “AGNG: response written for $RequestId”.

## Phase C — EDIT

**Otherwise If** `TargetMode` contains `EDIT`:

1. SSH `cat` prepop:
   ```bash
   cat "~/Desktop/Codex/…/requests/$RequestId/prepop.v1.txt"
   ```
2. **Ask for Input** — prompt: “Edit payload for $RequestId” — Default = Shell Script Result.  
3. Save as `CleanedText`.  
4. SSH write (escape carefully; prefer base64 if body may contain newlines — v1.1):

```bash
# v1 simple (single-line preferred):
printf 'MODIFIED||%s\n' "$CleanedText" > "$ROOT/response.v1.txt"
printf 'MODIFIED\n' > "$ROOT/status.v1.txt"
```

If Owner wants route after edit, use menu first or append:

```text
MODIFIED||ROUTE:G0||<edited body>
```

5. Notify success.

## Phase D — Unknown mode

Show Alert + Stop. Do not SSH.

## Hardening checklist (Owner)

- [ ] Shortcut name exact  
- [ ] Tailscale IP verified live  
- [ ] SSH key works without interactive prompt  
- [ ] Scripts never `rm -rf` / never write outside `requests/<id>/`  
- [ ] Pushover URL percent-encodes `||` as `%7C%7C`  
- [ ] Test with a disposable `C0-TEST-…` request before production gates

## What this Shortcut must never do

- Run arbitrary Owner-pasted shell from BODY  
- Call Netlify/Cosmos/Supabase APIs  
- Write triad GREEN receipts  
- Approve without displaying `requestId`
