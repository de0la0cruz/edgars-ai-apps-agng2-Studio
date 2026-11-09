# B9 operator plan/status/resume/result candidate

This versioned successor supplies a supported, effect-free operator interface
without selecting the package or changing any accepted B6/B7/B8 artifact.

## Commands

All commands retain the existing required `--config` argument. B9 does not read
the configuration file, but keeping the common CLI shape avoids a second entry
point.

```sh
gragctl --config config/runtime.toml plan \
  --plan /absolute/run-plan.json \
  --case /absolute/operator-case.json \
  --state-dest /absolute/run-root/operator-00.json

gragctl --config config/runtime.toml status \
  --state /absolute/run-root/operator-00.json

gragctl --config config/runtime.toml resume \
  --state /absolute/run-root/operator-00.json \
  --evidence ADMISSION=/absolute/admission.operator-evidence.json \
  --state-dest /absolute/run-root/operator-01.json

gragctl --config config/runtime.toml result \
  --state /absolute/run-root/operator-final.json
```

The case and evidence formats are defined in `schemas/operator-case.v1.schema.json`
and `schemas/operator-evidence.v1.schema.json`. Checkpoints are emitted by the
tool, not edited by the operator.

## Named waits

The stage is derived from the exact evidence index on every read:

1. `PLAN_READY` waits for `ADMISSION`.
2. `ADMITTED_WAITING_RESULTS` names each missing result among REGISTRY,
   EXCHANGE, ASTSP, SSE, and RASE_SPARK.
3. `EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE` waits for the candidate.
4. `CANDIDATE_READY_WAITING_AUDIT` waits for the designated audit.
5. `AUDIT_PASSED_WAITING_REGISTRATION` waits for G0 registration.
6. `COMPLETE` exposes `result` with no remaining waits.

Out-of-order evidence, changed referenced bytes, wrong run IDs, changed evidence
at an existing identity, audit/candidate mismatch, or registration/candidate/
audit mismatch fail before a new checkpoint is written. An exact duplicate is a
read-only no-op.

## Proof boundary

`COMPLETE` means the operator checkpoint binds the evidence descriptor set and
can open the registered candidate. It is not a claim that the candidate is
canonical or approved, and it is not B8 PASS, GREEN, LIVE, Path-1, runtime
selection, provider execution, or external publication. B10 still owns full
end-to-end acceptance, interruption/fault tests, and blind probes.
