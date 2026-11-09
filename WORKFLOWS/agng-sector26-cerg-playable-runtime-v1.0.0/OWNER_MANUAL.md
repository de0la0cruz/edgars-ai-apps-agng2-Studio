# CERG-R(ASe)LDLOMLAN — S26 runtime successor candidate

This is an offline-tested continuation adapter, **not a selected live runtime**.
The existing `bin/cerg` remains unchanged. This candidate uses its S13 v2.7.0
checkpoint controller and packages the exact H1–H7 modules in `cerg_s26.membrane`.
It never imports the reference `membrane.py` attachment.

## Command board

From the AGNG2 repository root:

```sh
./bin/cerg-s26 face
./bin/cerg-s26 doctor
./bin/cerg-s26 status --state-root /absolute/run/control --generation-root /absolute/GENERATIONS/RLDLOMLAN
./bin/cerg-s26 result --state-root /absolute/run/control --generation-root /absolute/GENERATIONS/RLDLOMLAN
```

`face` shows the successor boundary. `doctor`, `run`, and `resume` currently return
`S26_RUNTIME_NOT_SELECTED`, exit 2, with exact remaining runtime gates and no
effects. They cannot use predecessor GREEN to claim S26 admission. There is no
mock fallback and no export command. `status`/`result` read the existing S13
checkpoint; result still requires exact candidate, audit and G0 registration.
Reading an old registered result is not current runtime activation.

## Offline reproduction

```sh
runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python -I -B WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.0.0/tests/run_suite.py
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=WORKFLOWS/agng-sector26-cerg-rase-harness-membrane-v1.0.0/src runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python -m unittest discover -s WORKFLOWS/agng-sector26-cerg-rase-harness-membrane-v1.0.0/tests -q
```

The tests create private temporary synthetic witnesses, admissions, process
observations, audit and registration fixtures. Those fixtures are explicitly
offline and are **not** real A0/G0 decisions or Spark/model execution proof.
No provider, network, store, or archive effect is exercised.

## Continuation API and evidence contract

`cerg_s26.continuation.continue_offline` accepts a frozen M01 catalog/witness,
M04 context, full H4 spans, exact quote/locus records, five descriptor references,
current test M06, phase coordinator and deterministic test port. It requires an
existing S13 checkpoint waiting for CANDIDATE. Callers do not create another
state machine. It produces a candidate evidence descriptor which the existing
S13 `resume_checkpoint` consumes; A0 AUDIT and G0 REGISTRATION remain separate.

Each lens envelope has exactly `descriptor` and `result` fields. `result` is an
absolute path/SHA256/byte-count reference identical to the already accepted S13
artifact. `descriptor_sha256` hashes canonical UTF-8 sorted compact JSON of the
descriptor fields excluding itself. The envelope itself is independently pinned
by its path/SHA256/bytes. All five retain their own rank and evidence class and
must bind the same run, wave, source snapshot, witness and revision. No lexical
or vector proxy substitutes for a missing lens. Spark requires its 3.5.7 identity,
resource reference, process identity and observed-stop fields; offline fixture
observations do not prove those facts on the host.

The point-of-use H4 adapter is bounded to a **1 MiB witness** for whole-witness
exact verification, not whole-archive ingestion. Larger witnesses fail RESOURCE_HOLD;
unsupported formats stay pending and retained. No normalized offsets, fuzzy
quotes, changed editions, generated relations promoted to source-explicit, or
lost qualification/countercontext are accepted.

Staging must already exist, be owner-private and outside source. One OS lock and
one immutable run-level start journal fence all generation inputs. Raw output is
persisted before parsing and postchecks. An unresolved start, partial journal,
unload failure, or conflicting input never retries the generator. Preserve such
runs for independent reconciliation. Completed identical calls read back exact
artifacts without another call. Constructors do not create directories.

## What remains before live use

1. G0 publishes the parallel resource/provider preflight; two-peer transport
   receipts close both implementation prerequisites.
2. A0 independently audits this exact candidate and frozen contract once.
3. Only on PASS, G0 binds the exact successor candidate. That is not activation.
4. Resolve real backend, process-isolation probes, Spark collector, M06 admissions,
   and EDC-02 provider compatibility. Local Ollama/MLX is not silently an allowed
   Claude/OpenAI canon substitute. Paid provider spend remains held.
5. Separately admit a real bounded canary and its invocation authority; prove five
   real results, Spark shutdown, raw output, citations, independent execution
   audit, registration and M07 release/reachability. Then exact activation and C0
   readback are owed. H7 historical closure is not rewritten by this candidate.

Path-1, Cosmos, Netlify, P2 RFI, provider spend, Graphify rebuild and canonical
promotion stay held. This adapter supplies no administrative, signing or root
authority. Same-effective-user filesystem custody is an explicit trust assumption.
