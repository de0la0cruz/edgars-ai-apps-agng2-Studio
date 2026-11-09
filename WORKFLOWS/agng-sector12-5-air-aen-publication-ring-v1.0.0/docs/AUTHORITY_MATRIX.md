# Authority matrix

| Actor | Author proposal | Verify exact counterpart | Root approve | Hold signer key | Sign | Broadcast approved `TxRaw` | Close finality |
|---|---:|---:|---:|---:|---:|---:|---:|
| Nine `AIR/<lane>` endpoints | Yes | No | No | No | No | Yes, exact bytes once | Preliminary observations only |
| Exact `MINI/<lane>` counterpart | May author Mini-native work under prior rules | Yes | Only if it is A0/C0/G0 and domain-accountable | No by role alone | No by role alone | Optional, but Air is preferred for this ring | Proposal/result verification |
| `MINI/A0` | A-domain | Yes | A-domain only | Through admitted Mini signer boundary | Under exact approval | May recover after reconciliation | Audit/domain closure |
| `MINI/C0` | C-domain | Yes | C-domain only | Through admitted Mini signer boundary | Under exact approval | May recover after reconciliation | Source/domain closure |
| `MINI/G0` | G-domain | Yes | G-domain only | Through admitted Mini signer boundary | Under exact approval | May recover after reconciliation | Operations/domain closure |
| Mini signer adapter | No | Validates artifacts | Cannot originate approval | Yes, Mini only | Exact `SignDoc` only | No | Emits signed-byte release |
| Sector 11 relay | No semantic authorship | Signature/delivery checks | No | No | No | Carries bytes only | No |
| Four validators | No lane authority | Consensus validation | No AGNG approval | Validator consensus keys only | Block votes | Gossip/consensus | Commit blocks |

## Domain routing

```text
AIR/A* -> MINI/A* -> MINI/A0
AIR/C* -> MINI/C* -> MINI/C0
AIR/G* -> MINI/G* -> MINI/G0
```

No root may approve another domain merely to bypass a queue. A formal custody
handoff must be recorded under the existing AEN rules before any exceptional
substitution.

## Approval versus signing

Root approval is an authenticated policy decision over exact transaction facts.
Signing is the cryptographic operation performed only by the admitted Mini
signer adapter after it verifies that decision. Neither a root label nor a
Sector 11 endpoint key is automatically a Cosmos signing key.
