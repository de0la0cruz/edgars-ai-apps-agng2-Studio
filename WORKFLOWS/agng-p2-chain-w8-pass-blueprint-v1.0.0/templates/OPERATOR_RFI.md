# Request for information — one independent AGNG validator domain

This is an information request only. It is not a purchase order, account
creation request, deployment instruction, key-generation authorization, or
chain-start authorization.

## Project

The Owner is evaluating independent operators for one validator in a private,
custom CometBFT network. Each selected operator must control only its own
validator and must remain administratively and cryptographically independent
from the other selected operators.

## Questions requiring written answers

1. Will your legal entity operate one validator from an exact pinned custom
   binary/source digest rather than only a prelisted public protocol?
2. What legal entity contracts for and operates the service? List parent,
   subsidiary, reseller, and subcontractor relationships relevant to it.
3. Will the infrastructure account, administrators, monitoring, CI/CD, on-call
   team, and incident response remain under your exclusive control?
4. Can you attest that neither the Owner nor another validator operator will
   receive root/admin access to your validator?
5. Can you generate and retain a unique Ed25519 consensus key inside your own
   signer/KMS boundary and return only its public key?
6. Who controls the consensus sign-state writer and double-sign protection?
7. Can you attest that your KMS/signer/control plane is not shared with another
   selected AGNG validator operator?
8. Can P2P be publicly reachable while RPC and administrative surfaces remain
   private or loopback-only?
9. Which provider account, region, and jurisdiction would host the node?
10. What public channel can independently confirm your identity, willingness,
    scope, and incident contact?
11. What monitoring, on-call coverage, uptime target, maintenance process, and
    incident-notification commitment do you provide?
12. What are the one-time and recurring prices, billing interval, taxes,
    minimum term, cancellation terms, and data/key-destruction terms?
13. Can you provide signed, hash-addressed evidence binding the final public
    key, node ID, endpoint, binary digest, configuration digest, and service
    scope without exposing secrets?
14. What additional technical or contractual prerequisites would you require?

## Explicit restrictions

- Do not generate a production key or deploy a node in response to this RFI.
- Do not request Owner secrets or private corpus material.
- Do not accept payment until a separate exact Owner authorization is issued.

