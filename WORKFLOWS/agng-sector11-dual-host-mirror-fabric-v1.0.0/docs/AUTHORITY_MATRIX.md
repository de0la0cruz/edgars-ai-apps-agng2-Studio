# Authority matrix

| Actor | Compute/read task clone | Return signed capsule/ref | Write Mini canonical worktree | Publish candidate to chain | Approve | External effect |
|---|---:|---:|---:|---:|---:|---:|
| `AIR/A0`, `AIR/C0`, `AIR/G0` | Yes | Yes, to exact counterpart | No | No | No | No |
| Six `AIR/<child>` mirrors | Yes | Yes, to exact counterpart | No | No | No | No |
| Six `MINI/<child>` endpoints | Yes | Yes | Only within current task/path custody | Only after separate current AEN child-publication adoption | No | Only through an existing explicit gate, never from relay receipt |
| `MINI/A0`, `MINI/C0`, `MINI/G0` | Yes | Yes | Under current AEN custody | Under existing AEN contract | Yes, within accountable office and current contract | Only when every existing predicate is satisfied |
| Sector 11 relay/watcher | Store, verify, wake | Delivery receipts | No semantic edit | No | No | No |
| Grok Bot (optional) | Notification/dispatch | May carry a noncanonical copy | No | No | No | No |

## Publish versus approve

“Publish” means submitting content-addressed candidate material under a current,
task-scoped AEN publication contract. It is not approval, merge, deployment,
signature, or broadcast. The newer Owner instruction allowing Mini children to
publish must be adopted explicitly because earlier local packages allowed only
the triad to participate in PEACH/publication. Until that successor contract is
GREEN, the implementation reports `CHILD_PUBLICATION_ADOPTION_REQUIRED`.

## Air root names

Air A0/C0/G0 mirror role and domain responsibility only. They are intentionally
not AEN roots. Their process environments must omit `AEN_ROOT_ID`; setting it is
a host-proof failure.
