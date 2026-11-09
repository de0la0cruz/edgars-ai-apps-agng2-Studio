# Package format and reproducibility

`PACKAGE_MANIFEST.v1.1.json` is excluded from its own payload, as is its sidecar. The external deterministic archive and its sidecar are also excluded. Every other regular package file is listed in lexical package-relative path order. Every non-sidecar payload file has exactly one same-directory sidecar whose bytes are:

```text
<64 lowercase hexadecimal SHA-256><two spaces><basename><LF>
```

The payload aggregate is the SHA-256 of the concatenation, in manifest order, of:

```text
<sha256><two spaces><decimal byte count><two spaces><package-relative path><LF>
```

The delivery archive must be produced after verification with lexical member order, regular files mode `0644`, directories `0755`, uid/gid `0/0`, empty owner/group names, mtime Unix epoch `0`, no links/special members, POSIX path names, and deterministic gzip metadata. The archive and archive sidecar live beside, not inside, the package directory.

Rebuilding the archive must not regenerate the package manifest or its `generatedAtUtc`; those bytes are already frozen. A changed source, sidecar, manifest, archive, or aggregate digest requires a successor package rather than a silent replacement.
