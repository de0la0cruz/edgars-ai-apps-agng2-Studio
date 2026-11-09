# Dropbox setup

## Choose the access type first

Create one scoped Dropbox API app for the deployment. Dropbox offers two content-access choices:

- **App Folder** (default): the app can act only within its dedicated folder under `/Apps`. Choose this for a new private corpus contained entirely there.
- **Full Dropbox**: the app can act, within granted scopes, across the account. Choose this only when users must select arbitrary pre-existing Dropbox folders.

The application still enforces configured source/output boundaries, but Dropbox's access type is the outer permission boundary. Dropbox's [OAuth guide](https://developers.dropbox.com/oauth-guide) recommends least privilege and explains both choices.

## App Console configuration

1. Open the [Dropbox App Console](https://www.dropbox.com/developers/apps) and choose **Create app**.
2. Select **Scoped access** and the access type chosen above.
3. Give the app a deployment-specific name.
4. On **Permissions**, enable exactly:
   - `account_info.read`
   - `files.metadata.read`
   - `files.content.read`
   - `files.content.write`

   `files.metadata.read` is also required for webhook notifications. No sharing, contacts, team administration, or account-write scope is required.

5. On **Settings → OAuth 2 → Redirect URIs**, register the exact callback URI:

   ```text
   https://your-host.example/api/dropbox/oauth/callback
   ```

   For local interactive testing, register the exact local URI from `.env.example`:

   ```text
   http://localhost:3000/api/dropbox/oauth/callback
   ```

   Dropbox matches registered redirect URIs. Production redirects must be HTTPS; the adapter allows HTTP only for `localhost` or `127.0.0.1`.

6. On **Webhooks**, register a publicly reachable HTTPS URL:

   ```text
   https://your-host.example/api/dropbox/webhook
   ```

   Dropbox cannot reach a localhost webhook. A temporary HTTPS tunnel may be used for manual development validation; do not commit its URL or credentials.

7. Set **Allow public clients (Implicit Grant & PKCE)** to **Allow**. Dropbox exposes PKCE and legacy implicit grant under one combined App Console control, so this setting must be enabled for this application's authorization-code flow with PKCE. The application does not request or consume an implicit-flow access token.

## Environment

Inject these values only into server/worker processes:

```text
DROPBOX_APP_KEY=<App Console app key>
DROPBOX_APP_SECRET=<App Console app secret>
DROPBOX_REDIRECT_URI=https://your-host.example/api/dropbox/oauth/callback
DROPBOX_ACCESS_TYPE=app_folder
```

Use `full_dropbox` only when the created Dropbox app is a Full Dropbox app. `DROPBOX_REDIRECT_URI` must exactly match the value registered in the console and the deployed callback URL. Neither app secret nor any OAuth token belongs in `NEXT_PUBLIC_*`, browser storage, test fixtures, screenshots, or logs.

## Authorization behavior

The server uses Dropbox's recommended authorization-code flow plus:

- random `state`, with only its SHA-256 stored;
- PKCE using `S256`;
- exact redirect validation;
- short transaction expiry and one-time callback consumption;
- `token_access_type=offline` because synchronization runs in a background worker;
- short-lived access tokens and an encrypted refresh token.

The authorization URL validator accepts only Dropbox's two exact authorization hosts, `dropbox.com` and `www.dropbox.com`. The code exchange uses the PKCE verifier without sending the app secret in that request; the app secret remains server-only and is used for refresh-token operations and webhook signature verification. The adapter supplies the runtime's native `fetch` implementation to the Dropbox SDK.

The refresh token is encrypted using AES-256-GCM. The tenant ID, Dropbox connection ID, key version, and purpose are authenticated as additional data, so a ciphertext cannot be moved to another connection. `TOKEN_ENCRYPTION_KEY` must decode from base64/base64url to exactly 32 bytes. Keep old key versions available while rotating and re-encrypt each envelope before retiring an old key.

Dropbox's [OAuth guide](https://developers.dropbox.com/oauth-guide) documents `state`, PKCE S256, exact redirects, short-lived tokens, and the offline refresh-token option. The [official JavaScript SDK reference](https://dropbox.github.io/dropbox-sdk-js/Dropbox.html) documents refresh-token support and the content methods used here.

## Folder and synchronization behavior

- Source roots are read-only by application policy.
- The output root must be separate from every source root in both directions; nested or equal roots are rejected.
- Paths are NFC-normalized, absolute, slash-separated, and reject empty/`.`/`..` segments, backslashes, control newlines, and containment escapes.
- Initial recursive enumeration calls `filesListFolder` and follows `filesListFolderContinue` until `has_more` is false.
- The terminal cursor is stored per corpus root. Webhooks, polling, and manual sync all resume from it.
- Creates, modifications, moves, and deletes are applied idempotently. A cursor reset causes a full reconciliation.
- Files are keyed by Dropbox file ID plus revision and hashes, not filename.
- Downloads request the frozen revision and fail if Dropbox returns a different revision.
- Generated files use create-only mode by default. Explicit overwrite requires a separate user confirmation and Dropbox revision precondition.
- Files up to 150 MB use `filesUpload`; larger allowed outputs use upload sessions. The application policy's configured output limit may be lower than Dropbox's provider maximum.

The [SDK reference](https://dropbox.github.io/dropbox-sdk-js/Dropbox.html) documents `filesListFolderContinue`, `filesDownload`, `filesUpload`, upload sessions, and `authTokenRevoke`.

## Webhook verification

Dropbox first sends `GET /api/dropbox/webhook?challenge=...`. The endpoint echoes the validated challenge as `text/plain` with `X-Content-Type-Options: nosniff`.

For a notification POST, the server:

1. reads bounded raw request bytes;
2. computes HMAC-SHA256 using `DROPBOX_APP_SECRET`;
3. compares it in constant time to `X-Dropbox-Signature`;
4. validates the JSON shape;
5. enqueues cursor work and returns quickly.

The webhook contains account IDs, not changes. The worker uses `list_folder/continue` to discover actual changes. [Dropbox's webhook reference](https://www.dropbox.com/developers/reference/webhooks) specifies the challenge, signature, quick-response requirement, and cursor workflow.

Manual synchronization and polling remain recovery paths when webhook delivery or public routing is unavailable.

## Manual live validation

Use a small non-sensitive test folder:

1. Connect and verify the account display name.
2. Choose a source folder and a non-overlapping output folder.
3. Accept the privacy notice and run initial synchronization.
4. Confirm multiple list pages are consumed when present and the cursor is stored.
5. Add, modify, move, and delete one supported file; verify one idempotent change per revision.
6. Revoke access in Dropbox and verify the UI reports reauthorization instead of retrying indefinitely.
7. Reconnect and verify a new refresh-token envelope replaces the invalid connection state.
8. Approve a synthesis and verify only the output folder receives the Markdown and adjacent manifest.
9. Attempt an output path outside the root and verify it is rejected before an SDK write.
10. Request disconnect-with-data and verify `authTokenRevoke` is called, the connection enters `deleting`, active work is asked to stop, and the queued cleanup removes hosted retrieval data, local normalized version directories, and connection-owned metadata before recording completion.

## Errors and recovery

- `401` or revoked refresh token: mark the connection `reauthorization_required` and ask the user to reconnect.
- `429` or transient provider error: honor retry timing and use bounded exponential backoff with jitter.
- Cursor invalidation: discard the cursor and reconcile the root from a fresh recursive listing.
- Path conflict or read-only folder: show the exact operation as recoverable user action; never switch to a source path.
- Stale overwrite revision: stop and require a new preview/approval against the current revision.
- Duplicate filename: retain Dropbox file IDs and full display paths; never collapse records by name.
