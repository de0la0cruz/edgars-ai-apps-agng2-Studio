# Deterministic packaging recipe

The package manifest excludes itself and its sidecar from the payload aggregate. The external archive and archive sidecar are also excluded. This removes every self-hash cycle.

The frozen manifest timestamp is supplied once to `bin/build-package-manifest.mjs` and must not be regenerated during reproduction. Every regular file inside the package is mode `0644`; every directory is mode `0755`; symbolic links and special files are forbidden.

From the directory containing the package, using GNU tar and gzip:

```sh
PACKAGE=FORK_A_STEP3_STEP4_EXECUTABLE_FREEZE_AND_OWNER_ACCEPTANCE_v1
find "$PACKAGE" -type d -exec chmod 0755 {} +
find "$PACKAGE" -type f -exec chmod 0644 {} +
LC_ALL=C tar \
  --sort=name \
  --mtime=@0 \
  --owner=0 \
  --group=0 \
  --numeric-owner \
  --format=gnu \
  --hard-dereference \
  -cf - "$PACKAGE" | gzip -n -9 > "$PACKAGE.tar.gz"
sha256sum "$PACKAGE.tar.gz" | sed "s#  .*#  $PACKAGE.tar.gz#" > "$PACKAGE.tar.gz.sha256"
```

The sidecar byte format is exactly:

```text
<lowercase-sha256><two ASCII spaces><archive basename><LF>
```

Rebuild verification must compare the complete archive bytes and SHA-256, not merely extracted file contents.
