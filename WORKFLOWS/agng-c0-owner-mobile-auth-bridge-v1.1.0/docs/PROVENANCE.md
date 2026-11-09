# Provenance and successor deltas

This package is the source-bearing successor derived from the Owner's host-bound compressed specification dated 2026-08-14. It is intended for the exact target:

`/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-c0-owner-mobile-auth-bridge-v1.1.0`

The earlier `WORKFLOWS/agng-c0-owner-mobile-auth-bridge-v1` package and its compressed files remain historical inputs. This candidate does not rewrite, delete, install over, or reactivate them. Provenance does not confer current authority; `MANIFEST.sha256` identifies only this candidate's exact bytes.

## Security-hardening deltas from the compressed reference

The executable suite preserves the reference's routing and authority intent while tightening mechanics where the prose design would otherwise fail on this host:

- the visible request suffix is expanded from 8 hexadecimal characters to a server-generated 32-hex nonce-bearing identifier;
- ordinary macOS OpenSSH is carried over the confirmed Tailscale network; Tailscale SSH interception is not assumed or used;
- `_agngmobile` is a distinct, non-agent OS principal behind a root-owned forced command, rather than the shared `edgardelacruz` agent principal;
- requests and signed decisions occupy opposing-write spools, and the gateway's Ed25519 key is inaccessible to C0;
- a no-clobber signed decision plus `.ready` is the commit point; `status.v1.txt` is explicitly nonauthoritative;
- response text is canonical JSON transported as strict base64url, never interpolated into shell;
- `MODIFIED` creates a candidate and requires a successor request for changed bytes; it never edits a target or routes executable work;
- route selection is closed by effect class, target digest, idempotency key, resource revision, environment, and—when A1 is involved—an exact UI path/lease/fence manifest;
- test-only decisions are never admissible and cannot emit real handoffs;
- recipients must run the signed handoff verifier; file arrival and Agentastic pointer text remain nonauthority;
- the caller-authored C0 operation context is labeled `CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK` because this package cannot cryptographically distinguish C0 from sibling agents sharing the same macOS user;
- root staging, restricted-network probing, final trust sealing, local installation, and live smoke remain separate terminals;
- no provider-generation effect class is present, `OTHER` is zero-effect, and every Cosmos, Supabase, Netlify, provider, E4, and custody effect remains parked.

These deltas are constitutional corrections, not permission expansions. If a compressed-text statement conflicts with the manifested source and this package's fail-closed constitution, stop and request a fresh Owner decision; do not silently choose the more permissive interpretation.
