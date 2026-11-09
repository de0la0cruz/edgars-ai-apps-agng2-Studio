# AGNG3z engine identity and prestart contract successor

C0 offline implementation only, task `task_9ae72cfad0d940a890a8b556664d6228` under Owner request `req_80b043452bb64caea3a1444ec828cca0`. Predecessors are immutable. Nothing here starts a process on import. `runner.mjs` is a future, separately admitted entrypoint, not an instruction to run it now.

## Changed contract

The guard retains full `ps -ww` command paths and birth-time metadata. Relevant identities are corroborated with `lsof` executable text mappings, exact loaded inode/device versus the physical file, and a second process/argument read. Basename is a suspicion filter, never an admission identity. Selected Ollama must match its pinned physical binary. Another executable called `ollama`, an unknown interpreter, a Java/Spark/MLX process, a relevant mapping, incomplete observation, or identity drift fails closed. Tailscale's Sparkle updater is not Spark.

Exactly two existing tool-service invocation shapes can be distinguished from heavy engines: the Graphify MCP server with the fixed graph argument, and Gbot's workflow MCP script. This is not a Python whitelist. Each service must match its full invocation, physical mapped executable, same UID, and stable process tuple; heavy library mappings revoke the exclusion. Arguments are inspected locally and only their digests retained. Neither service is executed or stopped. G0's later inventory/smoke and A0 must review this narrow exclusion contract.

Cleanup requires the child handle to remain live and matches the original PID, parent, group, UID, birth time, full path, pinned executable, and selected-engine group ancestry before signaling only that group. Group occupants outside that identity fail closed. Missing identity never authorizes a kill. A failed cleanup preserves the phase lock and an honest failure.

Limits: this is sampled macOS metadata with a trusted same-UID owner, not an arbitrary-code or malicious-owner isolation proof. `lstart` is second-granular; an unreaped, still-live child handle and repeated PID/parent/group/executable checks constrain reuse, but cannot make signaling atomic against a malicious same-UID process. Non-engine applications outside the named interpreter/engine families are not comprehensively attested. Resource pressure, the exclusive phase lock, single model residency, exact listener PID, and independent admission remain mandatory.

## G0 conforming inventory task (next, not C0 authorship)

Task `task_83e448b4879a42da8643eb46685b1516` becomes claimable only after C0 transport quorum. Write a new G0 receipt under `.agng/state/g0/s26/agng3z-engine-identity-prestart-repair-20261005/`, never edit the nested predecessor.

Use `PRESTART_INVENTORY.schema.json` and the exact **flat snake_case** contract:

- `ollama`: physical executable pin (`path`, `bytes`, `sha256`); `ollama_version` is required.
- `model_root`, `model_manifest`, `modelDigest`, `model=embeddinggemma:latest`; `files` is exactly the manifest config and layer blobs, with physical paths, sizes and hashes. Other cached models are not selected.
- `ollama_home` and `existing_key`: metadata copied with its prior G0 evidence citation; bytes/inode/UID/mode and `bytesRead/hashed/generated/copied=false`. No private-key content read/hash/copy or new key. Metadata remeasurement remains a later custody gate.
- `admittedDownloads`: each historical request, authorization, scope and exact receipt pin, preserving admitted fetch history separately from `runtime_automatic_download=false`.
- `schema=agng3z.prestart-engine-inventory.v2`, `issued_by=G0`, exact run ID, `decision=PRESTART_INVENTORY_ONLY`; startup/qualification/admission false; cached-only and no-cloud true; automatic download/key creation false.

Known historical pins: engine receipt `7389e5d7…` authorized by `req_533a38a35c754f51bbb9b1db86ddba07` / `auth_98452a3788f7423cb7445bc1793f60e9`; OpenPGP receipt `caba46ad…` authorized by `req_6f841dd6902f4d5bba856a9eb79d24a5` / `auth_7478f8cabe9941efb4231375ad9b49f6`. Resolve full pins and scopes from preserved predecessor inputs/provenance; do not treat these abbreviations as verification.

After writing, run only the read-only validator with pinned Node:

```
/Users/edgardelacruz/.local/bin/node WORKFLOWS/agng-sector26-agng3z-engine-identity-prestart-repair-20261005/verify-prestart.mjs EXACT_G0_PATH FULL_SHA256
```

Success is `PRESTART_SCHEMA_AND_PIN_VALID_ONLY`, not engine admission. Preserve complete output and hash. C0 unit fixtures are explicitly isolated and cannot substitute for this actual G0 receipt. A0 task `task_a46783d7417c4610ae0c47ae16ebf0e0` independently audits the changed identity guard plus actual conforming G0 inventory, not the unchanged semantic investigation again.

## Preserved gates

Future STARTUP requires fresh G0 M06, exact new manifest + independent A0 audit + actual G0 prestart pins and lifecycle custody. It permits version/empty-residency observation only. EMBEDDING separately requires G0 acceptance of the actual released startup observation and its own fresh M06. No automatic retry. Evaluation stays eight holdout paraphrases on one pinned witness, no qualified nonregression baseline. Historical source/locus/disclosure gates remain. SSE, Spark, generation, and final audit are not completed by this repair.

No engine/provider invocation, key read/stat, downloads, package/global changes, Graphify rebuild, Path-1, Cosmos, Netlify, export, or P2 RFI. `STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED` remains unchanged. No PASS/GREEN/LIVE/admitted/integrated claim.
