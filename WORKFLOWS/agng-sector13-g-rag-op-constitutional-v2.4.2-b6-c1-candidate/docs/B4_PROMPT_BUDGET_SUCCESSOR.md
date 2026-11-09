# B4 prompt-budget successor

The 2026-09-14T16:54:02Z v2.4.0 invocation failed with the generation context
guard. Its result SHA-256 is
`0ff067f8a6099cdb79cbadbaf9055ca9970c3c7b02f8c2d17f5510efdeb80ec6`.
The old failure envelope discarded partial phase receipts. It cannot establish
whether candidate or critique hit the guard, nor that zero calls occurred.

Source cause: B4 allowed 24576/32768 prompt bytes, while the actual adapter
requires UTF-8 bytes + 512 output reserve <= 8192. Four selected whole spans
can require 8952 bytes in the predecessor evidence JSON even before instructions. Critique further
repeated full locator metadata inside each candidate claim.

## Narrow repair

- Shared assembly/transport guard retains the 8192 context and 512 output caps.
  It remains a conservative byte proxy, not an exact tokenizer or memory proof.
- Select a ranked prefix of complete retrieved spans within a 4096-byte JSON
  evidence budget. Never cut text, skip over an oversized leading record, read
  another revision or fabricate evidence. If the first span cannot fit, block.
- Preserve the complete retrieval in the private result. Candidate and critique
  record included/excluded IDs and source/locator digests. Omitted records are
  not model-examined evidence; the prompt and result disclose that limitation.
- Candidate schemas allow citations only to the included prefix. Full original
  locators remain attached to the resulting claims. Critique uses the exact
  same prefix and passes only claim ID/text/evidence IDs, not repeated locators.
- Candidate/critique prompts are checked before admission/model calls. Large
  questions or unusually large outputs can still fail closed; no retry, cap
  increase, semantic acceptance or guaranteed model success is inferred.
- Failure receipts retain phase and completed-call digests, never source text
  or model prose. The incomplete phase may have an unrecorded transport effect.

The source-bound offline matrix exercises all 212520 ordered four-record cases
from the current 23 records. It proves exact packing and prompt sizes only.
Synthetic three-claim critique fixtures are not actual inference or a semantic
quality result. Real output still has to pass the unchanged model/schema guards.

## Execution remains gated

No new live selection exists in this package. A separate Owner-office adoption
must bind its exact manifest, run/snapshot/model locks, packing policy, unchanged
caps and fresh G0 M06 requirement. Base v2.4.0 authority alone is rejected.
The new selection's `successor_adoption` path+SHA is itself covered by the
externally supplied selection SHA. This is local evidence integrity, not a
cryptographic Owner signature or protection from a malicious same-user writer.

Keep the existing v2.4.0 B4_COMPUTE lock path for cross-version mutual exclusion;
do not create disjoint locks that permit concurrent predecessor/successor calls.
The shared canary/exclusivity monitor and current G0 admissions remain mandatory.

One changed request may execute only after exact selection and current M06. Never
replay the spent request SHA `7186e48eac90dada3bec7dccc361e1040664de8dd09ad94d363b2c431ef36d18`.
No durable store, G0 lease consumption, Path-1, audit, GREEN or LIVE is included.
