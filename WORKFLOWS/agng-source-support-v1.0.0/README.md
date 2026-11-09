# Local source extraction for CERG Studio

This package discovers preserved source originals and archive members, produces immutable private text derivatives, and supplies native provenance to the versioned S13 + S26 runtime. It does not make provider calls, run source scripts, edit originals, or interpret source instructions.

Run the fixed installed interpreter with this package on `PYTHONPATH`:

```sh
PYTHONPATH=WORKFLOWS/agng-source-support-v1.0.0/src runtime/studio-source-support/env/bin/python -m cerg_sources catalog --repo .
PYTHONPATH=WORKFLOWS/agng-source-support-v1.0.0/src runtime/studio-source-support/env/bin/python -m cerg_sources prepare --repo . --source-id SOURCE_ID
PYTHONPATH=WORKFLOWS/agng-source-support-v1.0.0/src runtime/studio-source-support/env/bin/python -m cerg_sources profile --repo .
```

`catalog` lists source IDs, containers, member ancestry, format, and current extraction state. `prepare` verifies the selected original revision and every selected archive layer, performs local extraction in a separate sandboxed process, and returns an immutable receipt. Repeating it re-verifies the existing receipt and original bytes. A failed attempt can be retried explicitly with `prepare`; cache status otherwise remains visibly failed. `reverify_extraction` never repairs or re-extracts.

The frozen profile binds the extractor code, Python binary, installed Python package files, dependency lock, selected native binaries and dynamic libraries, OCR language data, offline ASR model, and sandbox bootstrap profile. Derivatives live under `runtime/studio-extractions`, separate from the source archive.

Supported text routes include UTF-8 text/code/calendar, streaming JSON and JSONL scalars with pointers and source lines, inert HTML and SVG text, DOCX text from original OOXML parts, PDF physical-page text with OCR fallback, decoded RTF, and modern Pages IWA text through libetonyek. Images use local English OCR. Audio uses local Whisper base on bounded decoded PCM; video adds timestamped sampled-frame OCR. Checksums remain explicitly labeled metadata. System metadata and compiled executables are retained as non-content. ZIP containers expose separately selectable leaves, including content-signature detection of `.dat` attachments and nested archives.

OCR and ASR can be wrong or empty and do not prove visual/audio meaning. Converted Pages and RTF paragraph locators are explicitly derivative coordinates. PDF, DOCX, HTML and SVG report excluded visual or embedded content. Video samples at five-second intervals, at most 60 frames; audio is limited to the first 30 minutes with explicit omitted duration. Empty extraction is unavailable for generation. No synthetic caption or invented source text replaces it.

Limits are explicit in the profile: 2 GiB per source/member, four ZIP layers, 20,000 entries and 8 GiB cumulative expansion per root, compression ratio 200, 1,400 characters per evidence block, 2 GiB normalized text, 3 GiB worker-group resident memory and 8 GiB staging. The parent watches memory, staging bytes, logs and wall time; children inherit CPU/file-size limits and are killed/reaped as one process group on termination. Network access and reads of original/home data are denied to parsers; they receive private staged copies only. Exhausted or invalid input remains visible with a bounded reason code.

Run the synthetic regression suite with:

```sh
PYTHONPATH=WORKFLOWS/agng-source-support-v1.0.0/src runtime/studio-source-support/env/bin/python -m unittest discover -s WORKFLOWS/agng-source-support-v1.0.0/tests -v
```
