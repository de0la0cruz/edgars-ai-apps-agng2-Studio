# Record Hashing

Sector 16 row results carry `content_sha256`. To avoid self-reference, compute
it from the result object after removing the `content_sha256` property.

Canonicalize the remaining JSON recursively:

1. object keys sort by Unicode code-point order;
2. arrays retain their declared order;
3. no insignificant whitespace is emitted;
4. strings, numbers, booleans, and null use JSON serialization;
5. UTF-8 bytes are hashed with SHA-256.

The supplied `closure-compiler.mjs` implements and verifies this procedure.
Artifact digests in evidence records are hashes of the cited artifact bytes,
not of display text, filesystem metadata, or a path string.

Manifests use lines of the form:

```text
<lowercase-sha256><two spaces><package-relative-path>
```

Paths are sorted bytewise and `MANIFEST.sha256` excludes itself. Live run
manifests follow the existing canonical project convention if it is stricter;
they may not weaken this digest or path-set requirement.

