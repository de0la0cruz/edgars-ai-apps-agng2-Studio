# CERG-R(ASe)LDLOMLAN full-run product face

`cergctl` is the reusable face over the activated Sector 13 constitutional
unit. It composes the existing strict RunPlan validator and B9 immutable
operator checkpoints; it does not create a second orchestrator or truth store.

From the repository root, `./bin/cerg` launches this exact source successor
without modifying the activated v2.6.1 environment. An installed v2.7.0 wheel
exposes the equivalent `cergctl` console command.

## Command board

```text
./bin/cerg face
./bin/cerg doctor --activation-record PATH --activation-sha256 SHA256
./bin/cerg run --activation-record PATH --activation-sha256 SHA256 \
  --generation-root PROJECT/GENERATIONS/RLDLOMLAN \
  --plan RUN_PLAN.json --case CASE.json
./bin/cerg status --activation-record PATH --activation-sha256 SHA256 \
  --generation-root PROJECT/GENERATIONS/RLDLOMLAN --state-root STATE_ROOT
./bin/cerg resume --activation-record PATH --activation-sha256 SHA256 \
  --generation-root PROJECT/GENERATIONS/RLDLOMLAN \
  --state-root STATE_ROOT --evidence-root EVIDENCE_ROOT
./bin/cerg result --activation-record PATH --activation-sha256 SHA256 \
  --generation-root PROJECT/GENERATIONS/RLDLOMLAN --state-root STATE_ROOT
```

`run` is idempotent. On its first invocation it writes the initial create-once
checkpoint beneath the selected run root. It then discovers exact
`agng.sector13.operator-evidence.v1` descriptors and advances them in causal
groups: admission, five results, candidate, audit, registration. If a required
descriptor is absent, it returns `CERG_FULL_RUN_WAITING` and the exact named
wait. Re-running the same command continues from the newest verified
checkpoint. Complete runs return `CERG_FULL_RUN_COMPLETE` and the exact audited,
registered, noncanonical result.

The product face does not reinterpret `RECEIVED` as execution, dispatch another
root, mint custody, or bypass G0 admissions. Producer/critic/auditor/registrar
automation writes the same evidence descriptors that the face consumes.

## Current selection boundary

This v2.7.0 source successor is implemented and tested but is not selected over
the byte-preserved v2.6.1 activation. Selection requires a separate build,
manifest, current-host installation, bounded canary, designated audit, and G0
registration. Until then, the live token continues to bind v2.6.1.
