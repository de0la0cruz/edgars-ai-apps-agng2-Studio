# Exact Owner decision words

Each block is independently scoped. Do not combine later blocks into an earlier
authorization.

## O1 — RFI only

```text
OWNER_AUTHORIZE_P2_FOUR_OPERATOR_RFI_ONLY_NO_PURCHASE_NO_DEPLOY
```

Meaning: send the exact RFI to candidate operators and retain responses. No
purchase, terms acceptance, account creation, credential issue, key generation,
deployment, chain start, A0 lane-send, or triad-fire.

## O2 — select candidates only

```text
OWNER_SELECT_EXACT_P2_OPERATOR_CANDIDATES_D1_D2_D3_D4_NO_PURCHASE
```

The decision artifact must enumerate exact legal entities and evidence-packet
digests.

## O3 — one provider purchase/onboarding

```text
OWNER_AUTHORIZE_EXACT_P2_DOMAIN_<D2|D3|D4>_PROVIDER_ONBOARDING_<QUOTE_SHA256>
```

The decision must bind provider, legal entity, quote digest, displayed price,
term, region, scope, and maximum spend. It authorizes only that provider.

## O4 — P0 freeze request

```text
OWNER_REQUEST_FREEZE_EXACT_FOUR_VALIDATOR_ROSTER_CANDIDATE
```

This requests assembly and validation. It does not seal P1.

## O5 — P1 seal

```text
OWNER_CONFIRM_AND_SEAL_EXACT_FOUR_VALIDATOR_ROSTER_<ROSTER_SHA256>
```

This must be issued only after reading the complete roster and cited packets.

## O6 — P2 verification request

```text
OWNER_REQUEST_INDEPENDENT_P2_CHAIN_W8_VERIFICATION_OF_SEALED_ROSTER_<ROSTER_SHA256>
```

This authorizes read verification only. The verifier, not the Owner wording,
determines whether the exact P2 terminal is earned.

## O7 — P3 request after P2 PASS

```text
OWNER_REQUEST_P3_BUILD_VALIDATE_DISTRIBUTE_AND_SEAL_EXACT_FOUR_VALIDATOR_SUCCESSOR_GENESIS_NO_START
```

This is invalid before a zero-miss P2 PASS receipt exists.

