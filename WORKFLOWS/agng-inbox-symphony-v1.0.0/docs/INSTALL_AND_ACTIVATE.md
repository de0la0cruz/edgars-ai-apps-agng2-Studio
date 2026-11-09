# Installation and Activation

This is the condensed human-readable sequence. The identical Owner prompt is
the executable steering instrument.

1. Verify the archive and package manifest before copying anything.
2. Locate the current active Sector 9, Sector 11, Sector 14.2, Sector 15A if it
   actually exists, Sector 16, AEN, critical-map, role-map, and worktree
   artifacts. Missing means `LOCATE_OR_CANONIZE_MISSING`; do not invent paths,
   child IDs, or authority.
3. Query Agentastic with supported `dev --json` commands for instances,
   capabilities, terminals/agents, workspaces, and worktrees. Bind exact terminal
   IDs and app-instance IDs to exact host-qualified lanes.
4. Confirm the current critical map is authoritative for scheduling. If the
   available map is only a candidate, install in shadow mode and await its
   existing adoption process.
5. Copy this package to a new immutable versioned workflow/package directory.
   Do not overwrite an older success.
6. Produce host-bound Mini and Air configs from the template. Bind every digest,
   absolute path, session, local G0 transport office, expiry, and activation
   publication.
7. Keep HTTP on literal loopback. Keep the Unix socket and runtime directory
   mode `0600`/`0700`. Do not put either database/journal on a network or shared
   filesystem.
8. Run `node --test tests/contracts.test.mjs`,
   `node scripts/verify-package.mjs`, and `doctor` from the installed copy.
9. Start one host-local service in shadow mode. Open the loopback UI beside the
   Agentastic worktree, or create an addressable pane with Agentastic's supported
   session-split command.
10. Run the negative and liveness canaries in the Owner prompt.
11. Activate automatic local delivery only after an exact AEN/Owner activation
    receipt exists and one-shot permit creation is bound. Cross-host delivery
    continues through Sector 11; no shared journal is introduced.
12. Adopt the lane instruction in every active lane at a safe session boundary.

Green requires exact live evidence. Package verification alone returns
`PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE`.
