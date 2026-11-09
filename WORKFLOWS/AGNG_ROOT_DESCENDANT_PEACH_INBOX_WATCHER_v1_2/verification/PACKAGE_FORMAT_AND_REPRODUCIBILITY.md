# Package format and reproducibility

The package manifest excludes itself and its sidecar from the payload to avoid a digest cycle. Payload entries are ordered by bytewise lexical package-relative path and bind SHA-256 plus byte count. Sidecars contain `<sha256><two spaces><same-directory basename><LF>`.

The external archive uses sorted paths, uid/gid zero, empty owner/group names, epoch-zero mtime, normalized file/directory modes, no symlinks or special entries, and deterministic gzip output. The verification command recomputes every payload digest, checks the child/root schemas and templates are strict JSON, scans for secret-like material, and runs the zero-effect self-test unless explicitly skipped.
