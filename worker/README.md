# Worker

One Worker, `opengym`, serves two hostnames. workers.dev and preview URLs are off.

- `opengym.janwerner.de`: the web app and `/api`, behind Cloudflare Access.
- `opengym-mcp.janw.eu`: only `/mcp`, everything else answers 404. It needs the secret
  `MCP_UPSTREAM_TOKEN` as a bearer. The Cloudflare MCP Portal checks the user and sends it; to rotate
  it, change both. No Access policy on this hostname, the Portal cannot answer its login page.

Resources are in `cloudflare.config.ts`; the hostnames are attached in the Cloudflare account. Several
optional parts of upstream's server are missing (admin, push, coach, integrations) and answer 404.

## Storage

Each user has one `ProfileDO`. The whole profile is one immutable object in the private R2 bucket
`opengym` under `users/<user-id>/snapshots/`. SQLite holds the current revision, write ID, checksum and
the history of the last 35 days with the media each snapshot refers to. A write stores a new object and
then swaps the pointer in one transaction; a stale write gets upstream's 409 with the current profile.
Stamps and merging are upstream's `api/sync-stamps.js`.

An alarm removes objects no kept snapshot refers to. **Do not put an age rule on this bucket**: a profile
that has not changed for months still lives in an old object.

## Backup

Every night at 02:45 UTC each profile goes to the bucket `opengym-backups`, as the same file that
Settings → Data & backup → Export backup (JSON) saves. Import backup restores it.

```sh
cf r2 objects get daily/<date>/<user-id>.json --bucket-name opengym-backups > backup.json
```

`daily/` is kept for 7 days, `weekly/` (Sunday) for 5 weeks, `monthly/` (the first) for 12 months.
`scripts/buckets.py` in `sphr2k/cloud` sets these rules. Photos, videos and passkeys are not in it.

## MCP

`src/mcp/server.js` serves upstream's tools plus ours: `update_workout`, the gym tools, strength
progress with the estimated 10RM, and more detail in the workout tools. A write goes through the same
path as a phone's, so a change made elsewhere meanwhile is merged or reported as a conflict. After a
deploy that changes tools, sync the Portal: `cf mcp servers sync opengym`.

## Local

```sh
npm run dev                 # port 8787, data stays local
OPENGYM_TEST_URL=http://127.0.0.1:8787 npm run test:integration
```

To sign in there with a browser, put `APP_ORIGIN=http://localhost:8787` and `RP_ID=localhost` into
`.dev.vars`. On macOS `cf dev` stops with `spawn EBADF` while the 13,000 media files are in
`upstream/frontend/dist/exercise-media`; move that folder away first.
