# C1 B3 Delta boundary entry contract

This is a create-once C1 successor slice for the Sector 13 B3 Delta write
boundary. It is not an activated package or runtime selection.

Before acting, verify the Owner B3 decision, the C0 B2 PASS receipt, the G0
custody bind, the exact writer-lease bytes, and the v2.2.0 predecessor
manifest. Do not edit any of those artifacts.

Hard rules:

1. C1 may implement and test the Delta boundary, but only `MINI/G0` may make a
   durable Delta commit or consume a writer lease.
2. Every attempted append must obtain a fresh G0 currentness observation and
   validate the exact lease bytes, run, epoch, fence, operation, table, expiry,
   revocation, and consumption state before the storage API is reached.
3. A missing, expired, revoked, consumed, wrong-run, wrong-scope, stale-root,
   or digest-drifted lease causes zero writes.
4. The effect ID binds the run, table, operation, partitioning, and exact row
   bytes. The same ID with different bytes is a conflict, never an overwrite.
5. A same-ID/same-bytes retry returns the already committed effect and performs
   no new write.
6. Delta commit metadata, not “latest version,” identifies the commit for an
   effect. An unresolved post-write commit is a reconciliation blocker and
   must not be blindly retried.
7. Source, registry, canon, sealed package, runtime selection, Path-1, and P9
   bytes are outside this slice.
8. PASS for this slice is not GREEN, LIVE, runtime activation, lease
   consumption, or a product-run completion claim.

