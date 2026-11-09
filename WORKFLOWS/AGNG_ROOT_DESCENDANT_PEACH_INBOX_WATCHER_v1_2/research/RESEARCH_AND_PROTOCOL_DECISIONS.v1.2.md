# Research and protocol decisions

The envelope retains CloudEvents-style identity/source/type fields while adding AGNG’s closed endpoint/accountable-root binding. Publication follows the durable-message pattern of writing payload and checksum before a final readiness marker. Processing follows at-least-once delivery with durable idempotency, not an unsafe exactly-once claim.

The root/child design applies least privilege and capability attenuation: a child proves a parent delegation and receives only an intersection of scopes. It cannot expand its parent authority. Endpoint-local watchers preserve distributed control locality and avoid the role collapse previously observed when one root acted simultaneously as party and external executor.

The create-once registry is topologically ordered so descendant parentage is explicit and cycles fail validation. Fence and expiry coupling prevent a child from retaining inherited access after its accountable root’s proof changes.

Sources informing the protocol shape:

- CloudEvents specification: https://github.com/cloudevents/spec
- CloudEvents Primer: https://github.com/cloudevents/spec/blob/main/cloudevents/primer.md
- NIST SP 800-207, Zero Trust Architecture: https://csrc.nist.gov/pubs/sp/800/207/final
- NIST SP 800-53 Rev. 5, least privilege and audit controls: https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final
- IETF RFC 7519 (`jti` replay resistance concept): https://www.rfc-editor.org/rfc/rfc7519
- systemd service hardening documentation: https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html
- Apple `launchd.plist` manual: https://keith.github.io/xcode-man-pages/launchd.plist.5.html

These sources do not create AGNG authority. The Owner authorization and live sealed evidence do.
