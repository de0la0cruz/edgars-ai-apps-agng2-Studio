# Example Pushover payload (no live secrets)

```json
{
  "token": "<FROM_ENV_AGNG_PUSHOVER_TOKEN>",
  "user": "<FROM_ENV_AGNG_PUSHOVER_USER>",
  "title": "AGNG C0 · AEN_EXTERNAL_REQUEST",
  "message": "C0-20260814T165312Z-a1b2c3d4\nAuthorize G0 prep for AEN publish (digest in request file).\nTTL 15m. Suggested ROUTE:G0.",
  "url": "shortcuts://run-shortcut?name=AGNG_C0_OwnerAction&input=text&text=BINARY%7C%7CC0-20260814T165312Z-a1b2c3d4",
  "url_title": "Open AGNG Owner Action",
  "priority": 1
}
```

POST endpoint:

```text
https://api.pushover.net/1/messages.json
```

Rules:

- Prefer form `application/x-www-form-urlencoded` as Pushover documents.  
- Do not commit real `token` / `user`.  
- `url` must percent-encode `|` as `%7C`.
