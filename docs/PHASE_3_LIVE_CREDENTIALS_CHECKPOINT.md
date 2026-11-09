# Phase 3 live-credentials checkpoint

Checkpoint date: 2026-07-14, America/Detroit.

This file contains safe metadata only. It must never contain API keys, app secrets, passwords, encryption keys, access tokens, refresh tokens, authorization codes, session cookies, or copied secret-display content.

## Completion state

Phase 3 credential creation and local live-mode activation are complete. The application is running locally in live mode. Screen recording and visual revisions remain deferred and were not required for this work.

- Browser URL: `http://localhost:3000/sign-in`
- Foreground development session: Codex-managed process session `81154`
- Docker PostgreSQL and Redis: healthy
- Migrations: current
- Knowledge artifacts: verified
- Health endpoint: HTTP 200 with web, worker, PostgreSQL, migrations, Redis, Dropbox configuration, and OpenAI configuration all healthy/configured
- `MOCK_EXTERNAL_SERVICES=false`
- No live-mode seed was run
- Dropbox OAuth authorization is complete, but no file synchronization or corpus upload has occurred

The root `.gitignore` explicitly ignores `.env`; the file exists with mode `0600`.

## OpenAI

- Dedicated project: `AGNG Corpus Architect`
- Organization ID: `org-Cm9k5G2gsU3YU1ouQ4S0t3HX`
- Dedicated project ID: `proj_GSNbOBhneTVS8MRK8PZdA2J9`
- Dedicated key name: `Codex`
- Dedicated key tracking ID: `key_7pruxkKeBKHMQsmc`
- The dedicated project lists exactly one active `Codex` key with `All` project permissions.
- The key was created through the encrypted Platform workflow and written directly to `.env` as `OPENAI_API_KEY`; its plaintext was never printed or documented.
- Organization billing is active.
- Project spend policy: `$12.00` monthly hard limit, with requests rejected after the limit is reached.
- Spend alert: 100% (`$12.00`). The limit and alert can be edited or removed later in project settings.
- A redacted `/v1/models` request returned HTTP 200. The configured `gpt-5.6-terra` model is available to this project.
- The two unused temporary `Codex` keys created in the Default project were revoked. `Codex 1` and all other pre-existing keys were left untouched.

## Local secrets

- `AUTH_SECRET` and `TOKEN_ENCRYPTION_KEY` are present and were validated without displaying their values.
- `AUTH_SECRET` meets the minimum length.
- `TOKEN_ENCRYPTION_KEY` decodes to exactly 32 bytes.
- All provider and non-provider values remain only in the ignored local `.env` or the macOS login Keychain.

## Dropbox

- Scoped app: `AGNG Corpus Architect`
- Permission type: App Folder
- Development access: only the owner
- Exact local redirect URI: `http://localhost:3000/api/dropbox/oauth/callback`
- Public clients (Implicit Grant and PKCE): `Allow`, required because Dropbox combines PKCE and implicit grant under one App Console control
- Webhook URI: intentionally unset for the localhost manual-sync test
- No generated long-lived development access token was created
- `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET` were written directly to `.env` without displaying their values.
- `.env` contains `DROPBOX_REDIRECT_URI=http://localhost:3000/api/dropbox/oauth/callback` and `DROPBOX_ACCESS_TYPE=app_folder`.
- The App Console confirmed the exact scope set successfully:
  - `account_info.read`
  - `files.metadata.read`
  - `files.content.read`
  - `files.content.write`
- All other optional Dropbox scopes remain disabled.
- OAuth completed successfully for the owner account using authorization code plus PKCE. The consent screen exposed only App Folder content access and basic account information.
- The encrypted refresh token was persisted through the existing connection repository; no token value was printed or documented.
- `/Corpus/Input/` and `/Corpus/Output/` were created inside `/Apps/AGNG Corpus Architect/` and then discovered successfully through the application's live Dropbox folder browser.
- No privacy acknowledgement was accepted, no corpus boundary was confirmed, no sync was run, and no content was sent to Dropbox or OpenAI.

### OAuth activation compatibility fixes

The first live OAuth attempt exposed two narrow compatibility gaps in the existing Dropbox boundary. They were corrected without changing the authentication architecture or scope set:

- `packages/dropbox/src/oauth.ts` now accepts the exact authorization hosts currently emitted by the official SDK: `dropbox.com` and `www.dropbox.com`. Other Dropbox subdomains remain rejected.
- `packages/dropbox/src/real-adapter.ts` supplies the runtime's native `fetch` implementation and performs the authorization-code exchange without an app secret so the official SDK includes the PKCE verifier. The secret remains available for refresh-token operations.
- `apps/web/app/api/dropbox/oauth/callback/route.ts` records only redacted error metadata if a callback fails; it never logs the authorization code, state, tokens, request URL, or response body.
- Focused Dropbox tests, the full 206-test suite, TypeScript checking, and formatting checks passed after the fixes.

## First local live user

- Sign-in email: `owner@agng.local`
- Display name: `Corpus Owner`
- Workspace: `Private Corpus`
- Workspace slug: `private-corpus`
- The random password is stored in the macOS login Keychain under service `AGNG Corpus Architect local login` and account `owner@agng.local`.
- The password was never printed or written to the repository.
- A redacted sign-in request with the exact configured Origin returned HTTP 200 and issued a session cookie, proving the credential account works.

To copy the password to the macOS clipboard without displaying it, run locally:

```bash
security find-generic-password -a owner@agng.local -s "AGNG Corpus Architect local login" -w | pbcopy
```

Then open `http://localhost:3000/sign-in`, enter `owner@agng.local`, paste the password, and select **Sign in**.

## Remaining first-use actions

These actions require the signed-in user and are intentionally not treated as credential-creation blockers:

1. Add only one or two non-sensitive test documents to `/Corpus/Input/`.
2. Personally review and accept the privacy acknowledgement in the application.
3. Confirm `/Corpus/Input/` as the read-only corpus root and `/Corpus/Output/` as the approval-gated output root.
4. Run the first manual Sync and validate the limited test documents before adding more content.
5. Do not configure a localhost webhook and do not upload the full corpus until the live path has been validated.

## Commands and process lifetime

Keep the foreground development process running while using the application. To stop it, send Control-C to its terminal/process. To stop PostgreSQL and Redis later:

```bash
docker compose down
```

Do not add `-v` unless local database volumes should be deleted intentionally.

Restart sequence:

```bash
cd "/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2"
set -a
. ./.env
set +a
docker compose up -d --wait
pnpm db:migrate
pnpm knowledge:verify
pnpm dev
```

Do not run `pnpm db:seed` while `MOCK_EXTERNAL_SERVICES=false`.

## Provisioning syntax note

With the repository-pinned pnpm 11.13.0, the verified invocation omits the extra separator:

```bash
pnpm db:create-user --email owner@example.com --name "Corpus Owner" --workspace "Private Corpus"
```

Using `pnpm db:create-user -- --email ...` forwards a literal `--` to Node 24's argument parser and fails before provisioning.
