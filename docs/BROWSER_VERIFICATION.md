# Browser verification

## Automated acceptance flow

`tests/e2e/mock-flow.spec.ts` runs Chromium against a fresh mock-mode Next.js server and verifies:

1. demo sign-in;
2. mock Dropbox connection;
3. source/output root selection and privacy affirmation;
4. synchronization of the three preserved ontology artifacts;
5. deterministic exact filename/Dropbox ID resolution;
6. streamed canonical naming answer with a clickable revision/line citation;
7. three-revision Synthetic Architecture draft;
8. retrieval/regex provenance inspection;
9. explicit approval and two mock Dropbox writes (Markdown plus manifest).

Run it with:

```bash
pnpm exec playwright install chromium
pnpm test:e2e
```

The owner server builds and starts its production bundle. The cloud portal remains a conspicuous
deterministic development mock because production rejects mock adapters. Next generates
`apps/cloud-web/next-env.d.ts` differently for dev and production, so that file is ignored as Next
recommends; the tracked `next-types.d.ts` supplies stable core/image declarations for fresh-clone
typechecking. Browser runs can therefore use Next's default isolated development output without
dirtying the source tree.

On failure, Playwright retains a trace and screenshot; CI also retains video according to `playwright.config.ts`. These artifacts can contain UI-visible source metadata, so treat real-mode recordings as sensitive and do not publish them by default.

## Manual responsive/accessibility pass

After automated acceptance passes, verify at a desktop and narrow mobile viewport:

- keyboard-only navigation reaches every control in logical order;
- visible focus is not clipped by cards/drawers;
- labels and accessible names distinguish source/output roots and duplicate filenames;
- source set remains visible in Chat and Synthesize and each source can be removed before a request;
- citation buttons open the source drawer at the strongest stored locator and return focus on close;
- exact, regex, and semantic contributors remain distinguishable without color alone;
- loading, empty, unauthorized, unsupported, stale, insufficient-evidence, rate-limit, and partial-failure states remain legible;
- sanitized Markdown cannot render scripts, event handlers, or unsafe links;
- the approval button states that it writes both the artifact and adjacent manifest;
- Settings distinguishes disconnect, hosted/local deletion, and user-owned Dropbox output retention.

Suggested browser sizes are 1440×900, 1024×768, and 390×844. Record the tested commit, browser version, date, failures, and any retained trace path in the release record rather than committing screenshots that may include sensitive paths.
