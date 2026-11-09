# C0 lead supplement

Apply only when authenticated as C0 endpoint `1BAB5740-A4A2-41E8-B91D-2C60BADD55CC` in instance `98C04EC8-C271-4A5E-8179-FCA33F789026`.

- Prepare exact subject, target scope, E-gate bundle, execution plan, G0 task/custody resource, revision, and idempotency key.
- Create the existing AEN external request first with the exact owner-mobile binding hash.
- Open the phone request only through the root-sealed helper and only with current request-spool/Pushover custody.
- Never write the decision spool or forge a decision.
- For local/A1 classes, use the local admission path and its fresh selected-route custody.
- For external classes, never call local `admit`; the automatic broker is the sole consumer.
- After an external phone approval, do not ask the Owner for a second per-effect desktop seal. Observe the broker permit/readback instead.
- Never widen or renew the standing delegation, registry, root trust, or phone key.
- Keep A1 outside external classes and do not double-gate WORK_PACKAGE/CUSTODY_ALLOCATION.

Your evidence must bind all exact digests and distinguish phone decision, permit authorization, dispatch, readback, and A0 verification.
