# S13–S26 executable successor 1.1.0

This implementation adds a concrete local MLX process and run/resume wiring to
S13's existing checkpoint controller. It is a candidate, not activated LIVE.
The public `bin/cerg` and predecessor `bin/cerg-s26` remain unchanged.

## Command face

From the AGNG2 repository:

```sh
WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/cerg-s26 face
```

After A0's independent changed-candidate audit and G0's exact binding, G0 must
provide an admitted local execution JSON and its approved full SHA-256. Use those
exact values, not the synthetic test fixtures:

```sh
WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/cerg-s26 doctor \
  --admission /absolute/path/to/g0-admission.json --admission-sha256 EXACT_APPROVED_SHA256
WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/cerg-s26 run \
  --admission /absolute/path/to/g0-admission.json --admission-sha256 EXACT_APPROVED_SHA256
WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/cerg-s26 resume \
  --admission /absolute/path/to/g0-admission.json --admission-sha256 EXACT_APPROVED_SHA256
```

`doctor` reads and verifies; it does not load the model. It must not be mistaken
for a completed generation. `run` and `resume` share one invocation journal and
are equivalent for effect deduplication. A verified completed result can be
replayed after the old execution window expires, without another model call.
An incomplete started journal returns `UNKNOWN_EFFECT`; never delete it to retry.
Missing bindings or unsafe telemetry fail closed. There is no mock fallback flag.

```sh
WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/cerg-s26 status \
  --state-root /absolute/run/control --generation-root /absolute/GENERATIONS/RLDLOMLAN
WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/cerg-s26 result \
  --state-root /absolute/run/control --generation-root /absolute/GENERATIONS/RLDLOMLAN
```

The continuation requires S13's five exact accepted RASe descriptors and its
`EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE` checkpoint. It neither runs those
earlier lenses nor fabricates their receipts. Successful generation stages one
candidate and advances S13 to `AUDIT`, not to GREEN. A0 and G0 remain separate
audit/registration authorities. Export and activation are not implemented here.

## G0 operator contract

`src/cerg_s26/execution.py` defines closed JSON fields for the execution admission,
bundle, selection, provider policy, backend and M06 envelope. Paths must be
absolute, physical (no symlinks), and exact SHA-256/byte references. Existing
state and `s26-staging` directories must be Owner-private (0700). The phase-lock
directory must be the same G0-designated private directory across host runs.

The bundle contains one frozen witness, its selected exact UTF8_BYTE spans,
qualification and countercontext, plus the accepted same-run Registry, Exchange,
ASTsp, SSE and Spark descriptors. It does not authorize whole-archive ingestion.
The witness verifier is bounded to 1 MiB; unsupported/oversize input is held.

The backend pins a physical Python executable, this package's `mlx_worker.py`, a
complete local model inventory, and a complete dependency-directory inventory.
Each inventory lists every regular file by relative path, bytes and digest;
symlinks, extra files and drift are rejected. The worker is invoked with `-I -S
-B`: no PYTHONPATH, user-site, sitecustomize or .pth execution. Only the pinned
dependency directory is added to the trusted interpreter's standard library.
G0 must inspect the interpreter/OS/native-library supply chain separately; this
is not an OS security sandbox. No model is selected, installed or downloaded by
this implementation. A real offline-compatible model and dependencies are still
required. The implemented API is MLX-LM's local `load` and `stream_generate`:
[official source](https://github.com/ml-explore/mlx-lm).

The executable admission must bind the runtime manifest, A0 audit, G0 selection,
one-call/zero-spend provider policy, current M06, exact run, host/chip/boot and
start/expiry window. G0 must resolve compatibility with the existing Claude/
OpenAI EDC alternation canon; a local adapter is not a canon waiver. Source
citations, exact quotes and model-proposed argument relations remain distinct.

Live telemetry rejects non-normal pressure, reserve below at least 6 GiB, swap
growth above at most 512 MiB, insufficient disk and another/unidentified engine.
The observer conservatively holds on Python/Java/MLX/Ollama/Spark-like processes
outside this invocation's ancestry. Busy hosts can therefore remain blocked;
it will not automatically kill unrelated processes or fabricate isolation.
Spark's pinned prior process must be observed absent before a new generation.
An owned process group is bounded to at most 600 seconds and is stopped/reaped.
Only one ready LLM may be observed. Shutdown must be observed before staging.

## Evidence and recovery

Run-local files (0600) include `generation.started.json`, raw generation bytes
before semantic checks, `generation.lifecycle.json`, a typed failure where
needed, and `generation.finished.json` only after verified completion. Partial
stdout is preserved on interrupted generation. Prompt/source bodies and stderr
contents are not logged; private raw output and candidates are sensitive corpus
derivatives and belong in the configured output root's retention/backup policy.

Source bytes and accepted earlier evidence remain unchanged. H5 checks every
claim's exact citation coverage; canned output and explicit-relation promotion
are rejected. Generated work remains PROPOSED_NOT_CANONICAL_NOT_APPROVED.

The local effective uid and the operator-supplied approved admission digest are
the authorization trust boundary. A checksum is not a signature or independent
proof that G0 approved it. Do not substitute self-authored JSON. AEN custody and
G0/Owner readback must establish that pin before invoking the command. Concurrent
hostile same-uid mutation/process disguise is outside this local boundary.

## Verification and next release edge

```sh
runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python -I -B \
  WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/tests/run_suite.py
```

Tests use synthetic evidence and actual small OS subprocesses; the MLX API is a
test double. They are not a real-model canary or A0 audit. After independent
audit and G0 policy/binding, a separately admitted bounded real canary must prove
generation and observed unload on the exact host before any activation decision.
Path-1, Cosmos, Netlify, RFI, paid providers and Graphify rebuild remain held.
