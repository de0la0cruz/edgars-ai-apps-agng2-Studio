# Handoff — iCloud Notes tag activation (paused)

**Paused:** 2026-08-29 ~11:14 local (EDT) / 15:14 UTC  
**Resume in minutes.** Do not restart the HTML retag. Do not `set body` on notes that already have a yellow tag. Leave Notes.app open. iCloud only. Nothing deleted. No `.pages` out of Pages. Do not commit unless Edgar asks.

---

## One-sentence status

HTML `<br>` never indexed tags; a real HID Space+Return tokenizer **does**; Courthouse is **185 activated**, paused at **223/249**; remaining rooms and multi-tag FAILs are next.

---

## Resume in 60 seconds

1. Confirm Notes.app is open and **frontmost**. HID keystrokes go to whatever is focused.
2. Do **not** relaunch `/tmp/file_notes_activate.py "01 Courthouse"` from index 0. That would re-process already-yellow notes (usually skip via `TRAIL_RE`, but HID on a miss can delete a real last character).
3. Resume Courthouse at **note index 223** (0-based: skip first 223 ids). Last completed log line:

   `11:13:58 OK 01 Courthouse 223/249 STATE OF MICHIGAN ['#world_Court'] total_ok=185`

   Next is **224/249**. Dump folder ids in the same AppleScript order as before (`f.notes.id()`).
4. After Courthouse finishes the last 26 notes, run the **same HID activator** on other rooms that already have trailing HTML tags (see “Where HTML retag stopped”).
5. Multi-tag FAILs need a **Find-each-tag** path (end-of-line tokenizer only activates the last token). Do not leave those as inert.

Activator PIDs **37818 / 37825 / 41864 were killed**. `pgrep file_notes_activate` should be empty. Notes PID **656** left running.

---

## Root cause (proven, do not re-litigate)

Apple Notes tags are **inline text attachments**: `com.apple.notes.inlinetextattachment.hashtag`.

Apple’s rule: type `#tag`, then **Space or Return**. Active tags turn **yellow**. On Mac, Return also confirms the tag popover.

`set body` / JXA HTML (`<div>#world_Court</div><div><br></div>`) only inserts **inert text**. Visible line breaks ≠ tokenizer. Same bug as paste/Shortcuts “put #tag in body.”

**Do not write `NoteStore.sqlite`.** TCC blocks it here; a bad write can corrupt iCloud Notes.

System Events AX **hangs** in this agent (window 1 missing / `UI elements enabled` never returns). Use **CGEvent HID**, not System Events keystroke.

---

## What actually activates a tag (working sequence)

Script: `/tmp/notes-activate-end.swift`  
Orchestrator: `/tmp/file_notes_activate.py`  
Log: `/tmp/notes-activate.log`

Per note, after `show note id …` and Notes frontmost:

1. Click editor at **(880, 820)** — calibrated to Notes window `{X:211, Y:345, W:1000, H:660}`. **Re-read window bounds** if the window moved.
2. Escape, Cmd-Down, Up, Up, Cmd-Right (land on trailing tag line).
3. Delete last character, **retype it**, **Space**, Return, Return, Escape.

That is the tokenizer. Proof on `got off phone with attorney` (`p16457`) and `I’m also incorporating the custody rule…` (`p134`):

- Tag **yellow** in the UI
- `#world_Court` **gone** from AppleScript `body`
- plaintext contains **U+FFFC** (attachment)

`hasObj` / U+FFFC alone is **not** proof (images/sketches also use FFFC). Proof = yellow **or** (`#cluster_tag` gone from body **and** it was there before).

**After activation, never `set body`.** It destroys hashtag attachments.

---

## Courthouse progress (paused)

| | |
|---|---|
| Folder | `01 Courthouse` (iCloud) |
| Total notes | **249** |
| Last processed | **223/249** `STATE OF MICHIGAN` |
| `total_ok` | **185** |
| `FAIL still-inert` log lines | **32** (duplicates; unique titles fewer) |
| Unlogged skips | already-yellow / no trailing tag match / tag not at end (e.g. long HTML with `#ccc` plus `#world_Court` mid-body: `p75`) |
| Remaining in list | **26 notes** (224–249) plus FAIL retries |

Single-tag `#world_Court` at end of note: **~10s each**, reliable.

---

## FAIL pattern (fix on resume)

End-of-line HID only tokenizes the **last** hashtag on the trailing line. `still_inert` is true if **any** listed tag remains in `body`.

Almost every FAIL is **2+ tags** on one line, e.g. `#world_Court #world_Lionel`. End-method may yellow the last tag and leave the earlier ones as inert `#text`.

Unique FAIL titles (retry with Cmd-F per remaining `#cluster_tag`, then same delete/retype/Space/Return):

- A para-real phenomenology of field-custody ordered… (several copies)
- CBT-NotGod integration…
- been hearing me, have been thinking I've been talk…
- Para-social field journal — a practice of field-cu…
- 2025 MCSF 2.0B(A) – Child Support Calculation FOC
- FOC Referee Hearing re. plaintiff’s motion for spe…
- Oreo-Muffin Packet: Final Review of Exhibits D & E (single-tag FAIL — Find or bounds/click miss)
- Hi, good morning. 3:50 a.m. Monday…
- COMPREHENSIVE FOUNDATIONAL CONTEXT FOR FUTURE FAMI…
- Exhibit A-E Table of Contents…
- Final Exhibit Matrix
- Mediation can be scheduled at any time informally…
- Holiday and school break parenting time are import…
- Yes, drafting this exhibit is a high-value step…
- ☀️*email my attorney pre med 2/20/23
- So you see what I've been dealing with. Co-parenti…
- Amy Court - rather than email - FOC 109…
- I said you not I called the court found the phone…
- In the relief requested, you asked for parallel pa…
- Okay, below is my response to the referee's decisi…
- Below is the Final Full Compilation of the Final O…

Also skipped / not at end: `p75` “To maintain custody and control…” — `#world_Court` not on the trailing line (`#ccc` CSS false positives in HTML). Use **Find `#world_Court`**, never a loose `#` search.

---

## HTML retag (titles restored, tags still inert unless HID ran)

`/tmp/file_notes_retag.py` — **paused earlier, do not resume as the activation solution.**

It strips leading `#cluster_…` divs and appends:

```
<div><br></div>
<div>#tag1 #tag2</div>
<div><br></div>
```

**Progress when HTML retag was paused (~10:00 local Aug 29):** `total_ok ≈ 2145`. Through Courthouse, Clinic, Accounts, Workbench, leftover Study, Library, Gallery, Household, Files, Workshop/Practice/marketing, Notes inbox **~174/235**.

**Not HTML-retagged:** Study annexes (Daily Entries, Open Discourse, Format Scratch, Field Prose, NotGod–AntiGod, etc.). Those may still have tags as **first line (stolen titles)**. Move tags to end with `set body` **only if no U+FFFC hashtag attachment yet**, then HID-activate.

---

## Tag vocabulary (locked)

Form: `#[cluster]_[specific_tag]` — one token. Clusters: `work_system`, `para_real`, `lyric`, `ledger`, `prose`, `process`, `world`.

Defaults live in `/tmp/file_notes_retag.py` `FOLDER_DEFAULTS` / `EXTRAS` / `MARKETING`. Cap ~5 tags/note. Skip Recently Deleted and locked notes.

Examples: Courthouse `#world_Court`, inbox `#world_Inbox`, Daily Entries `#ledger_Daily_Entry`, Open Discourse / Field Prose `#prose_Open_Discourse`.

---

## Filing (done, do not rerun)

10-series funnel **DONE** 23:19 local Aug 28. Receipt:

`CloudDocs/_ORGANIZE.study-10series.20260829T031907Z.v1.json`

7,703 moved, Field Prose 1,069, 1 note left in `05 Study`. Locked notes could not move.

---

## Scripts and logs (all under `/tmp`)

| Path | Role |
|---|---|
| `/tmp/file_notes_activate.py` | Orchestrator: inspect trailing tags → show → HID |
| `/tmp/notes-activate-end.swift` | CGEvent click + Space/Return tokenizer |
| `/tmp/notes-activate.log` | **Source of truth** for Courthouse cursor |
| `/tmp/file_notes_retag.py` | HTML move-to-end (inert only) |
| `/tmp/notes-retag.log` | HTML retag progress |
| `/tmp/notes-retag-batch.js` | JXA mutate written each HTML batch |
| `/tmp/file_notes_tags.py` | Old prepend pass (superseded; stole titles) |
| `/tmp/ActivateNotesTag.shortcut` | Signed Create Tag + Add Tags experiment; **not proven**; HID path won |

Test ids:

- `x-coredata://A95EB438-A18E-43C7-9012-72DA360D60B7/ICNote/p16457` — yellow `#world_Court`
- `…/p134` — yellow
- Account: **iCloud** only

---

## Next actions (priority)

1. Resume Courthouse ids **[223:]** with existing end-line HID (single `#world_Court`).
2. Add **per-tag Find** (`Cmd-F` exact `#world_Court`, never `#`) for remaining hashes in body; use for FAIL list and `p75`.
3. Re-read `CGWindowList` bounds before clicking if Notes moved.
4. Run HID on other HTML-retagged folders: `02 Clinic` … `12 Attic`, marketing folders, `Notes` inbox from ~175/235.
5. HTML-retag Study annexes **then** HID. Never `set body` after yellow.
6. Optional later: Shortcuts `CreateTagLinkAction` + `AddTagsToNotesLinkAction` for bulk — unsigned plist at `/tmp/ActivateNotesTag.plist`; **not verified**; do not block HID.

---

## Guardrails

- Notes must stay **frontmost** during HID.
- Window click **(880, 820)** assumes the 1000×660 window at (211, 345).
- `TRAIL_RE` only matches tags in a **trailing** `<div>`. Mid-body tags are skipped until Find exists.
- High-confidence only unless Edgar asks broader.
- Every item stays in exactly one room.
- Do not empty Trash. Do not mention secrets in user-facing text.

---

## User-facing line when you resume

HTML breaks were inert; Space+Return HID yellows tags. Courthouse paused at **223/249**, **185** activated. Next: finish Courthouse, then the other rooms, with a Find path for multi-tag notes.
