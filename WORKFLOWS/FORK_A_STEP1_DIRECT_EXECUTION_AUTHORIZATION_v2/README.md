# Fork A Step-1 direct execution authorization v2

This package replaces the earlier conservative workflow that could stop Step 1 merely because value-bearing hardware/threshold custody did not already exist.

The new decision is exact:

- the Owner authorizes an Owner-bound isolated local signer to create the five key-backed public identities now;
- the application deterministically derives the two fixed module accounts now;
- AI fills, seals, validates, and admits Step 1 now;
- a bounded loopback-only local genesis materialization and G1 smoke launch are authorized if required for verification;
- later hardware/threshold custody promotion and any public/external-value launch remain separate gates and do not block current Step-1 completion.

Read in order:

1. `OWNER_DIRECT_EXECUTION_AUTHORIZATION_FORK_A_STEP1_PUBLIC_BINDING_AND_LOCAL_GENESIS.v2.md`
2. `FORK_A_STEP1_DIRECT_EXECUTION_MACHINE_ORDER.v2.json`
3. `PASTE_THIS_TO_LOCAL_AI.v2.md`
