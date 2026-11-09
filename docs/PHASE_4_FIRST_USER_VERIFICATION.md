# Phase 4 first-user verification

Verification date: 2026-07-14, America/Detroit.

This record contains no password, password hash, session cookie, API key, refresh token, or other secret.

## Provisioning mechanism

The repository already provides a secure first-user mechanism, so no authentication code or public bootstrap route was added.

- Command implementation: `packages/db/src/create-user.ts`
- Workspace bootstrap: `packages/db/src/bootstrap.ts`
- Authentication: existing Better Auth email/password flow
- Public signup: disabled
- Password input: environment variable, 12–128 characters
- Password storage: Better Auth hash only
- Workspace role: `owner`
- Idempotence: rerunning for the same normalized email and owned workspace resolves the existing records and updates the credential hash
- Ownership guard: an existing workspace slug cannot be claimed by a different user; bootstrap throws unless the resolved user already has the `owner` membership

With pnpm 11.13.0, the verified command form omits an extra `--` separator:

```bash
pnpm db:create-user --email owner@example.com --name "Corpus Owner" --workspace "Private Corpus"
```

## Provisioned local owner

- Email: `owner@agng.local`
- Name: `Corpus Owner`
- Workspace: `Private Corpus`
- Workspace slug: `private-corpus`
- Role: `owner`
- Password location: macOS login Keychain, service `AGNG Corpus Architect local login`, account `owner@agng.local`
- Plaintext handling: never printed, committed, or stored in repository files

A redacted server-side sign-in probe returned HTTP 200 and issued a session cookie. A Chrome sign-in using the same Keychain-backed credential also succeeded.

## Authenticated browser verification

The signed-in owner loaded each expected protected page with its exact heading and authenticated navigation:

| Area       | Route         | Result     |
| ---------- | ------------- | ---------- |
| Corpus     | `/corpus`     | accessible |
| Chat       | `/chat`       | accessible |
| Synthesize | `/synthesize` | accessible |
| Runs       | `/runs`       | accessible |
| Settings   | `/settings`   | accessible |

The Phase 4 access-control verification was completed before Dropbox authorization, and no OAuth authorization or live corpus operation was part of that verification. Phase 3 was subsequently completed by connecting Dropbox and creating the empty `/Corpus/Input/` and `/Corpus/Output/` folders. No privacy acknowledgement, corpus synchronization, upload, retrieval, synthesis, or write was performed as part of Phase 4.

## Unauthenticated verification

A separate cookieless HTTP client requested every protected route with redirects disabled. Each route returned HTTP 307 to `/sign-in` with a route-specific `returnTo` parameter:

| Route         | Status | Redirect                          |
| ------------- | -----: | --------------------------------- |
| `/corpus`     |    307 | `/sign-in?returnTo=%2Fcorpus`     |
| `/chat`       |    307 | `/sign-in?returnTo=%2Fchat`       |
| `/synthesize` |    307 | `/sign-in?returnTo=%2Fsynthesize` |
| `/runs`       |    307 | `/sign-in?returnTo=%2Fruns`       |
| `/settings`   |    307 | `/sign-in?returnTo=%2Fsettings`   |

This confirms that an unauthenticated browser cannot render any of the five workspace areas.

## Sign-in recovery

To copy the local owner password to the macOS clipboard without displaying it:

```bash
security find-generic-password -a owner@agng.local -s "AGNG Corpus Architect local login" -w | pbcopy
```

Sign in at `http://localhost:3000/sign-in` with `owner@agng.local`, then paste the password. The application also exposes a normal **Sign out** button in authenticated navigation.
