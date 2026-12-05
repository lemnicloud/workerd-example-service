# workerd example service

A Cloudflare Workers project for testing the angelbase workerd runtime. It uses every binding the runtime supports, and `/api/all` runs a check of each one.

| Path | Tests |
|---|---|
| `/` | Static assets from `public/` |
| `/api/info` | `vars`, `request.url` scheme, `CF-Connecting-IP` |
| `/api/kv` | KV put, get, and list |
| `/api/d1` | D1 table, insert, and select |
| `/api/r2` | R2 put, get, and list |
| `/api/counter` | Durable Object with SQLite storage |
| `/api/queue` | Queue producer; the consumer writes the last message to KV |
| `/api/cron` | Cron trigger, every minute; writes its last run to KV |
| `/api/ratelimit` | Rate limit, 20 requests a minute per client IP |
| `/api/secret` | Secrets Store secret `api-key` |
| `/api/cache` | Cache API |
| `/api/all` | Every check above; 500 if one fails |
| `/health` | Returns `ok` |

`wrangler.jsonc` also has an `observability` block, which angelbase ignores with a warning in the service log.

## Deploy on angelbase

```sh
abcli service create workerd-example --runtime workerd --tier <tier> \
  --repo https://github.com/lemnicloud/workerd-example-service --build "npm install"
abcli volume create workerd-example-state --service workerd-example --size 1024
abcli env set workerd-example WORKERD_SECRET_API_KEY=example --secret WORKERD_SECRET_API_KEY
abcli service deploy workerd-example
```

The live copy runs at https://workerd-example.lemniskett.in.angelbase.ai.id, and every push to `master` deploys it through a GitHub webhook (`abcli webhook create workerd-example github --kind github`).

Without the volume, the stored data is lost whenever the service restarts. Without the secret, `/api/secret` reports `"set": false`.

To check that data survives, call `/api/counter` a few times, run `abcli service deploy workerd-example`, and call it again: the count keeps going.

## Run locally

```sh
npm install
npm run dev
```

Open http://localhost:8787. Trigger the cron with `curl "localhost:8787/__scheduled?cron=*+*+*+*+*"` after starting with `npx wrangler dev --test-scheduled`.
