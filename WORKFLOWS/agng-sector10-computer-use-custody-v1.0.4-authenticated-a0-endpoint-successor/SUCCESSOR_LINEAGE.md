# Sector 10 v1.0.4 authenticated-A0-endpoint successor

This candidate is a byte-for-byte copy of
`agng-sector10-computer-use-custody-v1.0.3-host-binding-successor` except for
one semantic configuration correction and the mechanically required
package-version, test, documentation, provenance, machine-work-package and
manifest updates.

The one semantic correction is:

- `config/host-bound.v1.0.json` keeps the live GUI resource
  `TERMINAL:7816818C-CC4A-4BDB-A505-D4BEF16B8E34` unchanged;
- `roots[A0].endpointId` is restored from the pane UUID to A0's current
  authenticated AEN endpoint
  `agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/60C5A837-E8D5-4414-B7EA-E85721EF841D/A0`.

That separation is evidence-bound to:

- C0 publication `pub_d0c6041965d74ae197505f4eb9b1b1bf`, payload digest
  `7aee01c0dbb6da5c50d151cda6d608e0a511a887cd8cf6deea3cb9b67c72eabd`;
- G0 durable readback
  `.agng/fork-a/g0/w8/G0_SECTOR10_V103_AGENTASTIC_BINDING_READBACK.20260816T112542Z.v1.json`,
  SHA-256
  `2e7d7946b8722978021105487124d53b60c91e0784d9a083b9f5d0728df764d7`;
- A0 durable finding
  `.agng/fork-a/a0/path1/A0_V103_L18_BREAKS_A0_BROKER_ACCESS_L53_IS_CORRECT.v1.json`,
  SHA-256
  `2e3830e24087a5aa8bbe533f6857aeacf10988e301629fdae3852685377f32a5`.

The A0 evidence identifies the namespace error precisely: broker command
identity is compared to the authenticated configured root endpoint, while a
`TERMINAL` resource names the live Agentastic GUI pane. Substituting the pane
UUID into the root identity would reject A0 commands and independent
readbacks. Rebinding AEN to make the defective configuration true is not part
of this successor.

The v1.0.3 predecessor manifest digest is
`b9c6c03eed86889ecbfb7f86101310bd635e3804a3a08e3a73cb2331c818488e`.
The protocol remains `AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0`.

The exact machine package admits only:

1. C0 immutable source/evidence verification;
2. A0 independent read-only identity/resource-namespace audit;
3. G0 read-only live-pane and AEN endpoint comparison; and
4. a C0 three-root mismatch-zero join after all three verified publications.

It contains no W1-W7 task, shadow materialization or start, key generation,
TCC change, LaunchAgent operation, provider invocation, or external effect.

`packageStatus=CANDIDATE_NOT_ACTIVE`

`externalEffectsAuthorized=false`

`custodyTransferred=false`

`semanticOutcomeEstablished=false`
