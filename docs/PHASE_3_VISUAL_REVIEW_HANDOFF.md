# Phase 3 visual-review handoff

Status recorded: 2026-07-14, America/Detroit.

## Continuity decision

- Phase 1 local mock activation and the Phase 2 read-only live-activation audit do not require a screen recording.
- The user has inspected the interface and is satisfied with the current presentation for purposes of completing Phases 1 and 2.
- A screenshot is sufficient for a static layout, copy, state, spacing, or responsive-layout question.
- Defer screen recording until Phase 3. Request it only when the issue cannot be established from a screenshot or DOM/browser inspection—for example, animation timing, focus movement, scrolling behavior, a transient state, or a multi-step interaction failure.
- If recording becomes necessary, stop at a resumable boundary before asking the user to quit and restart Codex. First record the running processes, current URL, page/state to reproduce, commands to resume, and outstanding checks in this file or a dated companion note.

No credentials, provider calls, deployment changes, or production-code changes are authorized by this handoff.

## Phase 3 parameters

1. Re-read the repository `AGENTS.md`, this handoff, `README.md`, `docs/BROWSER_VERIFICATION.md`, and the applicable security guidance before acting.
2. Use deterministic mock mode (`MOCK_EXTERNAL_SERVICES=true`) and never request, read, reveal, or create Dropbox/OpenAI credentials.
3. Review Corpus, Chat, Synthesize, Runs, Settings, and the contextual-status inspector. Preserve exact document-revision, citation, provenance, approval, and output-boundary behavior.
4. Prefer live DOM/browser inspection and targeted screenshots. Do not create an archival screen recording by default.
5. If the user supplies a screenshot, treat it as sufficient evidence for static visual findings and identify the viewport/page/state represented.
6. Ask for recording only with a concise explanation of the motion-specific fact that cannot otherwise be verified.
7. Separate observations into: verified defect, accessibility issue, responsive issue, preference, or no change needed. Do not redesign or alter architecture.
8. Do not edit production code during review unless the Phase 3 request explicitly authorizes implementation. If implementation is authorized, keep it limited to confirmed visual issues and run proportional browser/regression checks.
9. Store non-secret Phase 3 findings in `docs/` so a Codex restart does not erase continuity. Never store screenshots containing credentials or private corpus text.
10. Before quitting any application, write a dated resume checkpoint containing the authoritative repository path, running commands/processes, browser URL, mock sign-in action, completed checks, and remaining work.

## Runtime continuity

The authoritative repository is:

```text
/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2
```

The repository pins Node 24.18.0 and pnpm 11.13.0. PostgreSQL and Redis are supplied by Docker Compose. A local runtime mirror under `/private/tmp` may be used when iCloud filesystem watching prevents a stable Next.js development process, but the mirror is disposable and must never become the authoritative editing location. Rebuild it from the repository after a restart when needed; make source changes only in the repository.

Phase 1's requested manual browser smoke passed through mock connect, sync, exact search, grounded chat/citation inspection, synthesis, provenance inspection, approval, and mock write-back. A separate attempt to run the repository's Playwright command did not reach a green result because its temporary `127.0.0.1` test server and the local `localhost` application-origin configuration diverged at sign-in. No production code was changed for that runner-only issue. If Phase 3 reruns Playwright, give the server, `APP_BASE_URL`, and Playwright `baseURL` one identical origin before treating a failure as an interface defect.

Normal restart sequence from the authoritative repository:

```bash
docker compose up -d --wait
pnpm dev
```

Use `http://localhost:3000` and choose **Sign in to demo workspace**. Stop the foreground application with Control-C. Stop PostgreSQL and Redis later with `docker compose down`; do not add `-v` unless local database deletion is intentional.

## Updated Phase 3 prompt

```text
Continue in this exact AG:NG Corpus Architect repository from the completed Phase 1 mock activation and Phase 2 read-only activation audit.

Goal: perform the Phase 3 visual and interaction review in deterministic mock mode while preserving all completed work and restart continuity.

Read every applicable AGENTS.md, docs/PHASE_3_VISUAL_REVIEW_HANDOFF.md, README.md, docs/BROWSER_VERIFICATION.md, and docs/SECURITY.md first.

Boundaries:
- Keep MOCK_EXTERNAL_SERVICES=true. Do not request, read, reveal, or create real Dropbox/OpenAI credentials and do not call external provider APIs.
- Do not deploy, publish, change architecture, or modify authentication, tenant isolation, citation, provenance, approval, or Dropbox source/output boundaries.
- Review Corpus, Chat, Synthesize, Runs, Settings, and contextual-status states using the existing mock data and existing sign-in mechanism.
- Prefer DOM/browser inspection and targeted screenshots. A screenshot is acceptable for static layout, copy, spacing, state, accessibility, and responsive issues.
- Do not request screen recording unless a specific animation, focus transition, scroll behavior, transient state, or multi-step interaction cannot be validated from browser inspection or screenshots. Explain that exact need before asking me to restart Codex.
- First classify findings as verified defect, accessibility issue, responsive issue, preference, or no change needed. Do not implement visual revisions unless I explicitly authorize implementation in Phase 3.
- If implementation is authorized, keep changes narrowly tied to confirmed findings and run proportional browser and regression checks.
- Before any application quit or restart, write a dated resume checkpoint under docs/ with the repository path, running processes, exact browser URL and page/state, completed checks, remaining work, and exact resume commands. Never store secrets or private corpus text.
- If iCloud filesystem watching is unstable, run an unchanged disposable mirror under /private/tmp, but edit only the authoritative repository.

Lead with whether any recording is actually necessary. If not, proceed without it and finish with a concise, evidence-backed visual review and a durable local checkpoint.
```
