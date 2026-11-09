# Deterministic packaging recipe v3

`PACKAGE_MANIFEST.v3.json` and its sidecar are excluded from the payload aggregate. The external archive and archive sidecar are outside the package. The manifest contains neither its own digest nor the archive digest.

All package files are regular `0644` files, all directories are `0755`, and symbolic links, hard-link ambiguity, device files, sockets, and FIFOs are forbidden. Payload aggregate lines are bytewise lexically sorted and exactly:

```text
<lowercase-sha256><two-spaces><decimal-byte-count><two-spaces><package-relative-path><LF>
```

From the package parent, use GNU tar and gzip:

```sh
PACKAGE=FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_ASSURANCE_v3
find "$PACKAGE" -type d -exec chmod 0755 {} +
find "$PACKAGE" -type f -exec chmod 0644 {} +
LC_ALL=C tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
  --format=gnu --hard-dereference -cf - "$PACKAGE" | gzip -n -9 > "$PACKAGE.tar.gz"
sha256sum "$PACKAGE.tar.gz"
```

The archive sidecar is exactly `<lowercase-sha256><two-spaces><archive-basename><LF>`. A reproducibility check must independently rebuild and byte-compare the complete archive.
