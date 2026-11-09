# Studio source support

The browser's version 1.3 runtime accepts individual documents and archive members.
Open Studio with `bin/cerg-browser`, then select up to four sources and enter a
question. Search includes archive members; **Browse contents** opens a container.
The browser displays at most 100 matching rows at a time, with a button to show more.

Extraction runs locally. Supported inputs include UTF-8 text and code (read as
data), streaming JSON/JSONL, PDF, DOCX, HTML, SVG text, RTF, modern Pages, image OCR,
audio transcription, sampled video-frame OCR, and checksum metadata. ZIP contents
are detected by signature, including documents stored with `.dat` names and nested
archives. An archive itself is a container, not one selected document.

**Available** means a supported source can be selected. **Extracted on run** means
its text has not yet been prepared under the current extractor version. The host
reports empty, failed, and non-content entries explicitly. A picture without
recognized text remains preserved but is unavailable as text evidence.

PDF visual layout, OCR, transcription, converted Pages paragraphs, and other
extraction limits are recorded separately from the chosen passages. OCR and speech
recognition are machine-derived and can be wrong. The runtime does not infer the
meaning of a picture from its OCR or claim complete visual/audio understanding.

Original files stay in `CERG-R(ASe)LDLOMLAN SOURCE/`. Private derivatives and their
receipts stay in `runtime/studio-extractions/`, outside the archive. Each receipt
binds the original file, every selected archive-member layer, parser/tool/model
versions, normalized text, and locator map. Citations display format-specific
locations and retain original and derivative hashes. Replay verifies these
identities without silently extracting a replacement.

The pipeline scans the whole extracted selected source for relevant passages,
then processes at most 12,000 selected characters through the five local engines.
Only that bounded selected evidence goes to the configured Claude generation and
review backend. Local extraction does not upload the archive. Results are
noncanonical drafts; installation acceptance does not constitute canonical or
production admission.

Parser workers deny network access and writes outside private staging. Limits
cover CPU/wall time, process-group memory, output/staging size, archive depth,
expansion, collisions, and unsafe member names. Source code, macros, HTML/SVG
scripts, and external document links are not executed.

Version 1.3 uses `bin/cerg-play-v1.3`, a separate runtime package, installation
receipt, and run directory. The sealed `bin/cerg-play` version 1.2 runtime and its
accepted results remain available for historical verification. Browser jobs retain
their runtime version so old results keep their original verification path.

Useful read-only checks:

```sh
bin/cerg-play-v1.3 doctor
bin/cerg-play-v1.3 sources
bin/cerg-play-v1.3 verify --run-id=<existing-run-id>
bin/cerg-browser --check
```
