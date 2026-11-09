# v1.2.0 architecture

The package keeps the v1.1.0 native transaction planes intact and adds a fifth,
strictly bounded plane:

1. canonical native `ProductTransaction` encoding;
2. pure offline transition simulation;
3. deterministic commitment readback expectation;
4. source-locked full-state witness hashing for later W4 inclusion work;
5. CometBFT sequential signed-header verification.

The complete-light-client plane accepts no proof boolean. A later bound request
must cite an Owner-accepted checkpoint and a policy with exact chain/genesis
identity. The verifier initializes CometBFT from that height/hash, verifies each
intermediate header, and then requires two distinct witnesses to return valid
signed target headers whose height, block hash, AppHash, ValidatorsHash, and
NextValidatorsHash match the verified primary result.

The stock CometBFT HTTP provider can report evidence through a broadcast RPC.
Every provider is therefore wrapped: `ChainID` and `LightBlock` are delegated,
while `ReportEvidence` returns a typed local refusal. Confirmation for
destructive trusted-store reset always returns false.

The trusted light-block database lives under a private directory and a namespace
derived from SHA-256(chain ID, NUL, genesis SHA-256). A stored identity record
must match exactly; mismatch fails before database use.

The checked-in policy uses placeholder HTTPS endpoints and a zero genesis digest
with `enabled=false`. It proves source shape only. A later Owner-bound policy,
checkpoint, endpoints, and execution are separate effects.
