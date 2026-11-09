# Custody and security

## Key custody

- No private, mnemonic, recovery, validator, root, Owner, or account key may be
  copied to Air, placed in a capsule, printed, logged, or passed to a model.
- Production keys may not use Cosmos SDK's `test` or `memory` keyring backend.
  On macOS, bind the existing admitted production mechanism; the SDK's `os`
  backend uses Keychain, but same-user access must still be classified according
  to Sector 10 rather than overstated as hard isolation.
- A signer adapter receives only the approved digest-bound transaction and
  returns public signed bytes. It cannot choose message type, destination,
  amount, payload, gas, fee, or account autonomously.

## Public-data boundary

The default on-chain representation is a content commitment plus the minimum
public AEN metadata required for verification. Full source, journals, prompts,
semantic embeddings, private registry content, `.env`, API tokens, identity
data, or chain of thought are never inferred public merely because the chain is
called AEN.

## Message boundary

The live binding uses an exact allowlist of custom AEN publication type URLs.
Field-level validation must be implemented in the source-verified adapter. The
portable package also rejects standard high-authority prefixes. `x/authz`
GenericAuthorization is not a shortcut: it gives unrestricted permission for
the selected message type. `x/feegrant` is also unnecessary when Air merely
broadcasts Mini-signed bytes whose fee is already in `AuthInfo`.

## RPC boundary

- Use TLS public RPC URLs or loopback to a verified local light proxy.
- Pin chain ID, genesis, binary, four-node roster, trusted header, and witness
  identities in the active binding.
- Never place credentials in an RPC URL.
- A compromised broadcast RPC can drop, delay, censor, or lie about an
  unverified response. It cannot alter a signed transaction without invalidating
  the signature.
- Final closure uses a primary plus witnesses and a verified light-client
  header; two matching unverified JSON responses are not cryptographic proof.

## Effect and replay boundary

The Air's single broadcast is an external effect, but its scope is mechanically
fixed by Mini's signature and permit. The permit is consumed at dispatch. A
timeout becomes `UNKNOWN`, not permission to send again. Reconciliation first
queries the exact transaction hash and state. Only `KNOWN_NONCOMMIT` can lead to
a successor proposal/sequence/permit.

## Threat summary

| Threat | Control |
|---|---|
| Air agent tries arbitrary chain mutation | no key; exact signed bytes; type/field allowlist |
| Air modifies approved bytes | SHA-256, tx hash, signature and release validation fail |
| Root approves wrong domain | deterministic A/C/G route and topology binding fail |
| Sequence collision | per-partition WIP=1 lease and current account read |
| Duplicate/unknown broadcast | one attempt, tx-hash reconciliation, quarantine |
| Malicious RPC lies | light client with witnesses and state proof |
| Public-chain privacy leak | commitment-first classification and payload cap |
| Relay receipt mistaken for approval | outer Sector 11 authority assertions remain false |
| Generic delegation broadens Air | authz/feegrant prohibited in baseline |
| Unsupported/EOL stack | version/source proof blocks only the new ring, not chain recovery |
