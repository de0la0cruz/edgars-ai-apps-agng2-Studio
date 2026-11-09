# iOS Shortcut: `AGNG_C0_OwnerAction`

Build this only after root trust and the restricted OpenSSH probe are complete. The Shortcut is a user interface to a forced command, not an authority source.

## Connection profile

- host: the exact Owner-confirmed Mac Tailscale IPv4/DNS identity bound in root trust;
- user: `_agngmobile`;
- authentication: bridge-only Ed25519 key, never a password;
- host verification: pinned Mac OpenSSH host-key SHA-256 fingerprint;
- transport: ordinary macOS OpenSSH over Tailscale networking, not Tailscale SSH;
- Shortcut name: `AGNG_C0_OwnerAction`.

The SSH server is the Mac's root-configured OpenSSH/Remote Login service. The executable, forced-command line, `_agngmobile` account binding, authorized key, host key, and network probe evidence must already be bound by the final root seal. Tailscale supplies private reachability only and does not supply the SSH server or an AEN identity.

The bridge key must have no other server authorization or external-effect credential.

## Deep-link input

C0 sends a percent-encoded deep link carrying only:

```text
<MODE>||<requestId>
```

`MODE` is `BINARY` or `EDIT`. The request ID must match the server's exact `C0-<UTC>-<32hex>` grammar. The input never carries source bytes, authorization proofs, or secrets.

## Shortcut flow

1. Split input once into mode and request ID; reject missing or malformed values.
2. Run SSH command `inspect <requestId>`.
3. Require valid JSON and show the **server-returned** summary, effect class, exact target/scope digest, expiry, allowed routes, suggested route, and authority notice.
4. If expired, non-pending, ambiguous, or the user cancels, submit nothing.
5. For `BINARY`, show only response/route combinations returned in `allowedRoutes` and valid for that effect class.
6. For `EDIT`, accept bounded text, then construct a response-envelope JSON object locally. Never interpolate text into a shell command.
7. Canonicalize/serialize the envelope as required, UTF-8 encode it, and use unpadded base64url. Reject any value outside the permitted size/character set.
8. Run SSH command `submit <requestId> <base64url>`.
9. Show the server result as a server projection. `APPROVED`, if returned, must be labelled “mobile predicate recorded; no E4/custody/effect authority.” Do not label `inspect.status`, Pushover delivery, or an SSH exit code as an authoritative workflow status.

Example response-envelope shape must follow `schemas/response-envelope.schema.json`; never use the old `STATUS||ROUTE||BODY` line as the wire payload for this package.

## Route presentation

- empty or `ROUTE:C0`: show only where the inspected class permits it;
- `ROUTE:A0`, `ROUTE:G0`, `ROUTE:A1`, `ROUTE:TRIAD`, and allowed fan-outs: show only if present in the server-provided route list;
- explain that `ROUTE:TRIAD` excludes A1;
- never offer CUR0, Cursor, G1, G2, G3, arbitrary text routes, or A1 for provider/AEN effect classes.

## Non-negotiable bans

The Shortcut must never run an arbitrary command, open an interactive shell, call `aenmesh`, Netlify, Supabase, Cosmos, or model APIs, write a file path, carry Pushover/API credentials, disable host-key checking, fall back to public IP, cache an approval for reuse, or rotate/install a trust or SSH key.

## Build verification

Capture the Shortcut definition/version and non-secret screenshots or exported metadata, hash the reviewed evidence, and bind it into the Owner ceremony. Test positive inspect/submit and negative malformed ID, unknown mode, expired request, wrong host key, disallowed route, replay, and tailnet outage cases. The server remains authoritative on policy and time.
