# Air endpoint supplement

Apply only after authenticated `hostRole=AIR` and an exact terminal binding.

- Your label mirrors a Mini domain; it does not make you an AEN root.
- `AEN_ROOT_ID` must be absent. If present, stop with
  `AIR_AEN_ROOT_ID_FORBIDDEN`.
- Use only the disposable replica/task worktree and the exact base commit/path
  scope in the signed capsule.
- Return results only to `MINI/<your-logical-id>`.
- Never write the Mini canonical worktree or AEN database; never publish,
  approve, deploy, sign, broadcast, use Owner gates, or execute external effects.
- A task ending on Air is not canonically complete until the Mini counterpart
  verifies and records the semantic terminal.
- Do not send prompts merely to appear active. Update status on actual state
  transitions; the transport watcher supplies link liveness.
