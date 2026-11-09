# Lessons learned and explicit regression checks

- **Names are not authority.** Resolve application identifiers from supported inventory. Verify the actual M-C0 session and input state before delivery. A tab, empty prompt or old transcript is not fresh custody or readiness.
- **Workflow and model names differ.** AGNG Spark names the requested workflow. The user did not require a model named Codex Spark. Astra in M-C0 is an observation, not itself a mismatch.
- **Contact permission and cost limits differ.** Naming M-C0 authorizes that intended coordination, but does not establish a billing cap or grant other-agent contact. Do not treat ChatGPT sign-in as proof of free usage.
- **Preserve accounting integrity.** The earlier counter-reset defect stays covered by reconstruction and locked pre/post checks. Batch performance must not remove those checks or release unknown reservations.
- **Fixture transactions are not provider transactions.** The new atomic bulk method completes synthetic records inside one transaction. Rolling back SQLite cannot undo a provider call, so this method must not wrap external effects.
- **Benchmark claims must match measurements.** A 128-record single-run improvement is not a million-result throughput test. Fixed 64 batching remains quadratic; global authenticated accounting is still absent.
- **Exit zero is not proof of success.** textutil can emit malformed-input errors with exit 0. Check stderr, strict decoding, actual content, completeness and provenance. New tests cover 35 fixture cases.
- **Do not hide earlier failures.** Preserve broad-discovery failures from obsolete historical test expectations. Select the current tests explicitly rather than weakening the implementation to satisfy superseded behavior. Avoid shell sequences that mask a failed probe behind a later successful command.
- **Match runtime capabilities.** The installed Python lacked hashlib.file_digest. Portable chunk hashing replaced that unavailable helper. Test-harness errors are distinguished from adapter rejections.
- **Capture bounds are not execution containment.** Byte limits after allocation and caller flags do not prove hard deadlines, cancellation or cleanup. Do not reattempt denied termination through another route. The reviewer omitted inherited timeout-bearing tests that could signal a process.
- **Counts must describe real evidence.** Fixture completions, inventory hashes and offline PASS never count as essays, full-source reading, A0/G0 admission or a successful live run.

These lessons are saved with the deliverable and regression checks for later work. Unresolved production gates remain explicit.
