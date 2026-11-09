# macOS request-spool permission successor

Status: candidate, not installed.

This create-once successor changes only the trusted request spool and committed request directory mode from `02750` to `0750` for the admitted macOS/APFS host. It preserves exact `c0Uid:gatewayGid` ownership and rejects any ACL, symlink, group/world write, unexpected file mode, owner/group drift, link-count violation, or before/after identity change.

The change is bound to two completed factual inputs:

- C0 publication `pub_635d4cb0788e48cdb9beac837110f80c` recorded that the sandboxed package run could not retain the setgid bit and failed with `REQUEST_DIRECTORY_PROVENANCE_INVALID`.
- G0 publication `pub_e93fcefdc71c49f6aef51171528dfd38` independently established that macOS inherits the parent directory group without setgid, that ACL detection/clearing is effective, that create-time `mkdir(02750)` yields `0750`, and that later host `chmod(02750)` is possible but unnecessary for group inheritance.

This successor does not authorize installation, root staging, SSH changes, a standing delegation, a provider effect, a chain effect, signing, broadcast, database mutation, or deployment. The original v2.0.1 bytes remain historical evidence and are not edited.
