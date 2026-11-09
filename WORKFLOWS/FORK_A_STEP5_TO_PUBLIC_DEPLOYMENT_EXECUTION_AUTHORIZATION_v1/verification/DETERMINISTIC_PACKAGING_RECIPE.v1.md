# Deterministic packaging recipe

The package manifest and its sidecar are excluded from the payload aggregate. The external archive and its sidecar are outside the package. The manifest therefore contains no self-hash cycle.

Before packaging, every regular file is `0644`, every directory is `0755`, and symbolic links/special files are forbidden. Freeze `generatedAtUtc` once and do not regenerate it during a reproducibility check.

From the parent directory, with GNU tar and gzip:

```sh
PACKAGE=FORK_A_STEP5_TO_PUBLIC_DEPLOYMENT_EXECUTION_AUTHORIZATION_v1
find "$PACKAGE" -type d -exec chmod 0755 {} +
find "$PACKAGE" -type f -exec chmod 0644 {} +
LC_ALL=C tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
  --format=gnu --hard-dereference -cf - "$PACKAGE" | gzip -n -9 > "$PACKAGE.tar.gz"
sha256sum "$PACKAGE.tar.gz" | sed "s#  .*#  $PACKAGE.tar.gz#" > "$PACKAGE.tar.gz.sha256"
```

Sidecars are exactly `<lowercase-sha256><two-spaces><basename><LF>`. Rebuild verification compares complete archive bytes and digest.
