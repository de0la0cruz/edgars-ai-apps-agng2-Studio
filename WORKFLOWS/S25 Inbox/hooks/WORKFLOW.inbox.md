---
inbox_lens:
  enabled: true
  app: cosmos-il
  host: mini-ag-ng-2
  peek_self: 7
  peek_others: 3
  hop_limit: 2
  max_capsules_per_process: 8
  process_lock: owner_only
  dual_pane_required: true
  forum_is_dispatchable: false
  runner_poll: dispatchable-capsules-only
  matcher:
    auto_apply_confidence: 0.82
    propose_confidence: 0.70
    unrelated_below: 0.70
---

# Inbox Lens standing orders (Symphony adapter hooks)

These hooks mint or inspect incoming. They do not dispatch. The runner
only schedules a compiled-ready, lane-addressed capsule.

| Hook | Act |
|---|---|
| `after_create` | mint incoming on the assigned lane; run matcher. Do not mark dispatchable until compile-ready. |
| `before_run` | peek own incoming + own inbox. Refuse silent work-tree mutation. Dual-pane required. |
| `after_run` | if work-tree nodes changed, mark linked messages stale; emit observe-only CALIBRATION. |
| `before_remove` | seal remaining owned items or HANDOFF them. Never delete foreign. |

Keep the Inbox Lens pane open beside the work tree.
Process only items whose owner_lane is you.
Peek other lanes' tops. Never process a foreign inbox.
Cite message_id, capsule_id, or unrelated on every work-tree action.
