# Child publication migration supplement

This is a migration contract, not evidence that migration already occurred.

For each of the six bound Mini children, the AEN successor publication must
bind: logical ID, terminal UUID, accountable root, current epoch/fence, work
order, lease, exact allowed paths, candidate media type, maximum size, required
tests, expected terminal, idempotency key, and prohibition on approval,
deployment, signing, broadcast, secrets, and external effects.

The child may submit content-addressed candidate bytes. The accountable Mini
root verifies/approves under the existing root gate. The matching Air child
never publishes; it returns the same candidate bytes to the Mini child.

If the installed AEN MCP does not recognize the child as a publication subject,
stop with `CHILD_PUBLICATION_ADOPTION_REQUIRED`; do not use a root credential on
the child's behalf without a separately recorded counterpart handoff.
