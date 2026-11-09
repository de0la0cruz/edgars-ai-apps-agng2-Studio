# Sector 11 constitutional contract

1. The Mac Mini is the single canonical host.
2. The AEN triad remains exactly `MINI/A0`, `MINI/C0`, and `MINI/G0`.
3. The Air supplies nine mirror lanes and zero new AEN roots.
4. Exactly six children must be discovered, matched, and bound on both hosts.
5. Cross-host routing is bijective and same-role only.
6. Every capsule is signed, content-addressed, compressed, expiring, sequenced,
   base-commit-aware, and durably spooled before acknowledgment.
7. Divergent reuse of a message ID is quarantined; identical replay is
   idempotent and receives the same class of nonsemantic delivery receipt.
8. The relay cannot establish AEN authority, custody, publication, approval, or
   semantic success; the signed envelope schema fixes each assertion to false.
9. Air cannot directly mutate canonical source, AEN data, chain state, external
   control planes, secrets, signing devices, deployments, or Owner gates.
10. The exact Mini counterpart—not always a root—reviews and applies its Air
    counterpart's work. Root approval follows the existing accountable chain.
11. Source travels by Git object/ref/bundle or content-addressed capsule; a
    writable worktree and SQLite ledger never travel as shared filesystems.
12. Connection liveness is maintained by launchd, SSH checks, and spool state.
    Model liveness is event-driven and never maintained by prompt spam.
13. Computer use, focus, GUI, and pasteboard are separate host-local resources.
14. A current-session adoption injection is one bounded task and produces a
    receipt; relabeling never changes authority.
15. Roots activate first. Children remain parked until their exact identities,
    trust keys, sessions, and child-publication migration are admitted.
16. Any stale topology, role-map digest, terminal UUID, instance ambiguity,
    expired activation, wrong destination, unknown key, or base-commit mismatch
    fails closed.
17. Sector 11 extends Sectors 9 and 10. It does not silently rewrite their
    historical artifacts or weaken any conjunctive external-effect predicate.
18. WRITE_FORWARD applies: preserve original evidence, append successor records,
    and never rewrite a receipt to hide an error or authority boundary.
