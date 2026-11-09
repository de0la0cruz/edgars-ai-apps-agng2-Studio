# Operator evidence packet — template

One copy is required for each of D1–D4. Unknown or pending fields fail closed.
Do not include secrets or private key material.

## Identity

- Domain ID:
- Legal operator name:
- Registration/jurisdiction evidence:
- Official website:
- Public confirmation contact:
- Parent company:
- Subsidiaries/resellers/subcontractors involved:

## Infrastructure and administration

- Hosting provider:
- Provider account identity or non-secret commitment:
- Region and legal jurisdiction:
- Host identity or non-secret commitment:
- Administrative control owner:
- Monitoring/control-plane owner:
- CI/CD owner:
- On-call/incident-response owner:
- Negative-access test artifact:
- Statement that Owner has no D2–D4 admin access:
- Statement that other selected operators have no access:

## Consensus identity

- Consensus public-key type: Ed25519
- Consensus public key:
- Public-key fingerprint SHA-256:
- Node ID:
- Public P2P endpoint:
- RPC/admin binding:
- Signer/KMS operator:
- Sign-state writer identity or non-secret commitment:
- Double-sign protection description:
- Private consensus material included: false
- Shared signer/KMS/control plane with another selected operator: false

## Scope and availability

- Exact source digest accepted:
- Exact binary digest accepted:
- Exact configuration digest accepted:
- Chain identity accepted:
- Uptime/SLA:
- Planned maintenance:
- Incident-notification commitment:
- Start readiness window:

## Cost and contract

- Quote identifier and digest:
- One-time price:
- Recurring price and interval:
- Currency/tax:
- Minimum term:
- Cancellation/refund terms:
- Key destruction/return terms:
- Quote expiry:

## Attestation

The accountable operator attests that the statements above are complete and
that its validator's administration, infrastructure control, signer, and
sign-state writer are not shared with another selected AGNG validator domain.

- Accountable signer name/title:
- Signature method:
- Signed artifact path/reference:
- Signed artifact SHA-256:
- Signed at UTC:

