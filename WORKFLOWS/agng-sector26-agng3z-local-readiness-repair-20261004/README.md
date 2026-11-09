# AGNG3z offline repair successor

Owner request `req_367e063f67d545c4b95838c8033b89a0`, package digest
`f1ac01dfb3f45b4bdf5f4c3f72933f3796e99a731080a9131e3fc7049e56ef98`,
approved under `auth_293e278c58da48229c74c437b7dd9325` (ledger7441).
This is C0 task `task_3c138e9f49bb4dcb83d382d000033dc5` only.

Offline implementation is not admission, semantic qualification, final generation,
integration, or audit PASS. No engine, model, network, provider or verifier runs
are authorized by this package. The old runtime-selection STOP remains unchanged.

## Changed contract

1. `probe.mjs` accepts signed Darwin UIDs with bounded integer normalization;
   raw UID remains visible. Reserve is exactly `(free + inactive) * pageSize`.
   Admissions and measurements must identify `DARWIN_FREE_PLUS_INACTIVE_PAGES_V1`.
   Kernel pressure is numeric `kern.memorystatus_vm_pressure_level`, never a
   free-percentage or available-estimate alias. Floors remain 6GiB/512MiB growth.
2. The actual candidate profile is the v2 file bound by `OFFLINE_REPAIR_INPUTS.v2`:
   cached `embeddinggemma:latest`, manifest85462619, GGUF dimensions768 and context2048.
   Strict S12 required/allowed fields include profileId. The initial v1 without
   profileId is preserved as superseded, NOT selected. Metadata pins predate v2;
   v2 adds profile identity only. The preparation scripts are create-once tools,
   not an idempotent effect replay mechanism; do not rerun them on these paths.
3. G0 may issue `agng3z.prestart-engine-inventory.v2`, `PRESTART_INVENTORY_ONLY`,
   with startupObserved=false, embeddingQualified=false, admitted=false. It binds
   the physical Cellar executable, selected manifest and exactly its blob closure,
   model root and existing-key metadata from the old receipt. Key bytes never enter
   files[]; C0 preparation did not even stat the out-of-custody key. Cache plurality
   does not imply multiple resident models. Historical authorized downloads carry
   request/authorization/scope/receipt; runtime_automatic_download remains false.
4. One A0 audit of this changed manifest and G0 prestart receipt must use an honest
   scoped verdict. The candidate expects decision `PASS_OFFLINE_REPAIR_CONTRACT`,
   scope `OFFLINE_GUARDS_TWO_STAGE_STARTUP`, runtime_manifest_sha256, and exact
   selection_sha256, engine_sha256, profile_sha256, evaluation_spec_sha256. These
   field names specify a contract, not an instruction to return PASS if unmet.
5. Only a NEW separately admitted G0 resource/custody grant can run `runner.mjs
   STARTUP <admission-path> <sha>`. It requires `agng3z.local-resource-admission.v2`,
   `ADMIT_SERVE_ONLY_STARTUP_OBSERVATION`, max60s, zero corpus/model calls, current
   M06, exclusive phase, key-stat/owned-cleanup authority and the exact audit pins.
   It starts one owned loopback serve process, observes version and empty /api/ps,
   rechecks selected blobs and existing-key metadata, stops its own group and proves
   release. That limited observation is NOT proof of all filesystem/network effects.
   The existing HOME has a key; no absent-key fallback, key creation, download,
   pull, generate, chat, or model-load route is available. This entrypoint was NOT run.
6. G0 must accept that exact observation with
   `agng3z.startup-observation-acceptance.v1` / `ACCEPT_EXACT_SERVE_ONLY_OBSERVATION`,
   same boot/chip/runtime/engine/profile/audit and observation reference. Then a
   DIFFERENT fresh M06/custody admission may authorize EMBEDDING (max600s). The
   bootstrap grant can never be used for embedding. /api/ps digest semantics remain
   unmeasured until the admitted embedding request loads the exact cached model;
   post-batch residency is checked against exact name AND manifest digest, max one.
7. UTF8 max input1024 plus32 special-token allowance is a conservative byte budget,
   not certified tokenizer measurement. `truncate:false` remains mandatory; any
   overflow fails without truncating or expanding input. The 1232 pinned passages
   and12 frozen probes fit this byte budget; query is checked at execution. No
   source delta is admitted by that fact. Whole-archive adequacy remains unproven.
8. Eight holdout paraphrase queries on one witness measure only that limited task.
   Labels and thresholds are unchanged. Structural coverage/dimension/identity
   checks are explicit and fail before evaluation; no comparable semantic baseline
   exists. 1245 inputs in <=600s remains an unmeasured runtime feasibility gate.
9. A shared exclusive lock and per-admission immutable phase journal refuse uncertain
   starts/retries. Exact completed receipts can resume without effects. Only the
   still-owned child group may be signaled; unconfirmed release retains the lock.

## Remaining authority and evidence

G0 task `task_ce04477799c54238ac41e11b4187858d` follows C0 transport quorum2;
A0 task `task_70b4a5b231da4bed9767afac97f67682` follows both. No second semantic
audit of unchanged predecessor bytes. The historical Spark signature/extraction
finding remains narrow; unsigned npm verifier metadata has weaker provenance.
The executed verifier bundle is now explicitly pinned, with the A0 current-time
verification fact carried without rewriting the old scratch or receipt.

No actual SSE/Spark result, five-result assembly, expanded-source admission,
external-reference locus admission, final disclosure or final Claude generation
follows from offline tests. The 14 historical references are quarantined as
EXTERNAL_REFERENCE_UNBOUND, eligibleForDisclosure=false. Accepted CPU results stay
byte-intact. Source/Registry/canon/provider-alternation remain untouched. Do not
bulk stage untracked .agng/runtime binaries; no ignore/global configuration changed.

Next: G0 prestart inventory, one A0 changed-contract audit, then a NEW lawful
startup-observation admission or exact remaining miss. No automatic runtime start.
