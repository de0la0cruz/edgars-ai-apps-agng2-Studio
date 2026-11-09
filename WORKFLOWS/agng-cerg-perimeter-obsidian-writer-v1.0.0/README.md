# Guarded Obsidian projection writer — unselected successor

This package implements a real **local-file effect**, but is not activated.
P5.1 canary execution and independent M-A0 audit remain pending.
It does not modify the frozen perimeter package, core, source archive or binding.

## Commands

Run from this package using Node 24:

    node cli.mjs face
    node cli.mjs inspect-target --binding /absolute/BINDING.json --sha256 <exact-file-sha256>
    node cli.mjs plan --request /absolute/request.json --sha256 <exact-file-sha256>
    node cli.mjs run --request /absolute/request.json --sha256 <exact-file-sha256>
    node cli.mjs run --request /absolute/request.json --sha256 <exact-file-sha256> --approval /absolute/approval.json --approval-sha256 <exact-file-sha256> --act

Only the final command may create a projection. No installation, background
service, launch, provider request, source write, core resume or registration.
Do not fill the template with guessed data. The current request is UNBOUND.
The production CLI has no fixture flag, alternate collector or environment-based
Python override. It checks both frozen dependency manifests before import.

## Binding and execution contract

An exact reference has only a real absolute path, full SHA-256 and byte count.
Request shape is in config/request.template.json; null means HOLD.
Tenant/request/run IDs are bounded ASCII identifiers. A request ID is stable
through retries; changing it to evade uncertainty is forbidden.

The request pins a current-boot activation, the exact latest core checkpoint,
generation/state roots, and the dedicated target binding. The read-only core
bridge invokes the existing activation, checkpoint-chain and result validators;
only COMPLETE results with candidate, audit and G0 registration are eligible.
It does not call run, resume, export, a provider, or any state-producing core verb.

Privacy is LOCAL_ONLY_EXACT_RESULT. Attachments are denied. Collision policy is
CREATE_ONCE_DRIFT_HOLD. Pin an explicit output byte cap (maximum 256 KiB), memory
floor and disk floor for this canary; UNKNOWN is not zero. Measurements are fresh
OS free-memory bytes and statfs available disk bytes. This is **not** C0's
free+spec reserve method, and no other workflow's 6 GiB rule is imported.

The plan returns an intent digest, output digest and size, not candidate prose.
An execution approval must have exactly:

    {
      "schema": "cerg.perimeter.obsidian-projection-approval.v1",
      "decision": "AUTHORIZE_ONE_LOCAL_PROJECTION",
      "intentSha256": "<plan intentSha256>",
      "tenantId": "<request tenantId>",
      "requestId": "<request requestId>",
      "expiresAt": "<future UTC timestamp>",
      "ownerReference": {"path": "<actual Owner instruction record>", "bytes": 1, "sha256": "<full sha>"}
    }

The byte count above is a placeholder, not authority. Do not manufacture the
Owner record. This is a local exact-byte policy contract, not a cryptographic
Owner signature or AEN credential. The provisioning-only approval cannot stand
in for execution approval. Before a real act, an admitted operator must also
check the current Owner holds, exact resource/privacy scope and target choice.

## Output and recovery

Output is under:

    <bound-vault>/CERG-PROJECTION/<sha256(canonical([tenantId, requestId]))>/
      INTENT.json
      projection.md
      RECEIPT.json

Each file is create-once and mode 0600; the claim directory is 0700. INTENT is
durably written before the note; RECEIPT is written last, with fsync and readback.
There is no overwrite/delete/reset operation. Concurrent invocations have one
directory claimant. Exact completed replay is IDENTICAL_NOOP. Changed input,
edited note, receipt drift or incomplete claim refuses effects; ambiguous
partial state is RECONCILING_UNKNOWN_EFFECT, not an invitation to retry.

The projection identifies itself as rebuildable, noncanonical and unapproved.
Source prose and locators are escaped; HTML, URI, Markdown, frontmatter and
template punctuation remain literal. Citations and supplied evidence classes
are preserved, never promoted. An absent candidate class is visibly
NOT_SUPPLIED_BY_CANDIDATE, not an inferred epistemic label.
content_sha256 covers the exact UTF-8 content after the metadata separator;
the execution receipt independently pins the complete note hash.

Receipts distinguish existing core audit from the **pending perimeter audit**.
The implementation does not self-stamp GREEN/LIVE, choose a new auditor or
register the result. No source body is emitted in ordinary command output.

## Threat model and limits

The filesystem helper is private to this CLI, not an authority-bearing API.
It uses descriptor-relative O_NOFOLLOW traversal and exclusive creation;
all four bound target directories must retain owner-only modes and inode IDs.
For this first canary, .obsidian must remain empty: app/plugin/Sync setup is a
separate scope. No target is rematerialized if missing.

These controls do not defend against a malicious process with the same user
credentials, root, a compromised interpreter, or a globally rolled-back filesystem.
Ancestor replacement is checked again after the effect; a moved directory or
lost child-process response is uncertain, never automatically repaired.
The current Unix helper uses system Python 3 for stdlib filesystem calls; the
core bridge uses the already installed core Python environment. Neither is
installed/updated by this package. System-Python lifecycle remains host-owned.
Power loss and process kill are represented by incomplete-claim tests, not a
claim that every hardware failure mode was reproduced.

Official API references: [Python descriptor-relative operations](https://docs.python.org/3/library/os.html#files-and-directories)
and [Node statfsSync](https://nodejs.org/docs/latest-v24.x/api/fs.html#fsstatfssyncpath-options).

## Acceptance and next boundary

    node --test test/*.test.mjs
    node ../agng-cerg-perimeter-v1.0.0/scripts/check.mjs --offline

Tests create synthetic files only in private temporary directories. Fixture
receipt status does not certify a canary. Production-bridge rejection is also
tested. Tests do not write the real vault or delete test artifacts.

Before canary: obtain the exact eligible core result; pin the request/approval,
privacy/resource window and target; freeze source/core before hashes; execute
once; measure after hashes; package input/output/config/target and execution
proofs. Then request **one** M-A0 audit with current attestation. Existing five
perimeter adapters remain disabled until separately selected after their gates.
