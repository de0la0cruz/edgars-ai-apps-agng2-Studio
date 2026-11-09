# CERG-R(ASe)LDLOMLAN Command Tree

Version: 1.0.0  
Live face: repository-local `./bin/cerg`  
Installed equivalent: `cergctl`

```text
cergctl
├── face                                      [READ_ONLY]
│   └── Print the command board, effect classes, product name, schema, invariants.
│
├── doctor                                    [READ_ONLY]
│   ├── --activation-record PATH              required
│   └── --activation-sha256 SHA256            required
│       └── Verify exact bytes, activation predicates, and current boot.
│
├── run                                       [CREATE_ONCE_CONTROL]
│   ├── --activation-record PATH              required
│   ├── --activation-sha256 SHA256            required
│   ├── --generation-root PATH                required
│   ├── --plan PATH                           required on every invocation
│   ├── --case PATH                           required on every invocation
│   ├── --state-root PATH                     optional; derived by default
│   └── --evidence-root PATH                  optional; derived by default
│       ├── First call: validate and create checkpoint-000.
│       ├── Every call: consume available evidence in causal order.
│       ├── Waiting: exit 3 with exact named_waits.
│       ├── Complete: exit 0 with registered noncanonical result.
│       └── Identical repeat: no-op on the same latest checkpoint.
│
├── status                                    [READ_ONLY]
│   ├── --activation-record PATH              required
│   ├── --activation-sha256 SHA256            required
│   ├── --generation-root PATH                required
│   └── --state-root PATH                     required
│       └── Report stage, named waits, evidence present, and result readiness.
│
├── resume                                    [CREATE_ONCE_CONTROL]
│   ├── --activation-record PATH              required
│   ├── --activation-sha256 SHA256            required
│   ├── --generation-root PATH                required
│   ├── --state-root PATH                     required
│   └── --evidence-root PATH                  required
│       └── Revalidate chain and ingest newly arrived exact descriptors.
│
├── result                                    [READ_ONLY]
│   ├── --activation-record PATH              required
│   ├── --activation-sha256 SHA256            required
│   ├── --generation-root PATH                required
│   └── --state-root PATH                     required
│       └── Open only a COMPLETE candidate/audit/registration chain.
│
└── export                                    [G0_GUARDED_WRITE]
    ├── --activation-record PATH              required
    ├── --activation-sha256 SHA256            required
    ├── --config PATH                         required
    ├── --snapshot-id ID                      required
    ├── --dest PATH                           required lawful witness route
    ├── --write-plan PATH                     required B3 authorization plan
    └── --allow-incomplete                    optional; separately authorized only
        └── Export an admitted Neo4j snapshot via one consumable G0 write effect.
```

## Run-stage tree

```text
run
└── PLAN_READY
    └── ADMISSION
        └── ADMITTED_WAITING_RESULTS
            ├── RESULT_REGISTRY
            ├── RESULT_EXCHANGE
            ├── RESULT_ASTSP
            ├── RESULT_SSE
            └── RESULT_RASE_SPARK
                └── EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE
                    └── CANDIDATE
                        └── CANDIDATE_READY_WAITING_AUDIT
                            └── AUDIT
                                └── AUDIT_PASSED_WAITING_REGISTRATION
                                    └── REGISTRATION
                                        └── COMPLETE
                                            └── result
```

## Exact live preamble

```bash
cd /Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2

CERG_ACTIVATION="$PWD/.agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T121232Z.v1.json"
CERG_ACTIVATION_SHA="1ea662d9b2a28ceaf1911c5c454a3886da011f10037c0bfc8939901582c6789c"
CERG_GENERATIONS="$PWD/GENERATIONS/RLDLOMLAN"
```

## Exact command forms

```bash
# Board
./bin/cerg face

# Current-boot activation check
./bin/cerg doctor \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA"

# Initialize or continue a whole run
./bin/cerg run \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --plan /absolute/path/to/RUN_PLAN.json \
  --case /absolute/path/to/OPERATOR_CASE.json

# Inspect
./bin/cerg status \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --state-root /absolute/run-root/00-control/sector-13b/cerg-face

# Explicit continuation
./bin/cerg resume \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --state-root /absolute/run-root/00-control/sector-13b/cerg-face \
  --evidence-root /absolute/run-root/00-control/sector-13b/cerg-face/evidence

# Open completed result
./bin/cerg result \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --state-root /absolute/run-root/00-control/sector-13b/cerg-face

# G0-only guarded export
./bin/cerg export \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --config /absolute/path/to/runtime.toml \
  --snapshot-id '<exact-snapshot-id>' \
  --dest "$CERG_GENERATIONS/<wave-set-id>/<run-id>/01-rase-export/sector-13b-witness/<name>.json" \
  --write-plan /absolute/path/to/B3_STORE_WRITE_PLAN.json
```

## Important absence

There is no `./bin/cerg plan` command in v2.7.0. `run` performs plan validation
and checkpoint initialization. Older B9 documentation describing `gragctl plan`
belongs to the predecessor operator surface, not the selected product face.

## Effects at a glance

| Command | Reads activation | Writes checkpoint | Durable store write | Opens result |
| --- | ---: | ---: | ---: | ---: |
| `face` | No | No | No | No |
| `doctor` | Yes | No | No | No |
| `run` | Yes | Create-once | No | When complete |
| `status` | Yes | No | No | No |
| `resume` | Yes | Create-once | No | No |
| `result` | Yes | No | No | Yes |
| `export` | Yes | No | Yes, G0 only | No |

