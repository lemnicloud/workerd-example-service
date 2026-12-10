# workerd example service

A small [Cloudflare Workers](https://workers.cloudflare.com/) project that exercises every binding the **angelcloud** `workerd` runtime supports. It is a conformance and smoke-test fixture: each endpoint checks one binding, and `/api/all` runs all of them.

`workerd` is Cloudflare's open-source Workers runtime. angelcloud runs it on FreeBSD using the build in [`workerd-freebsd-build`](../workerd-freebsd-build), so a Worker can be deployed like any other service: from a Git repository, with a runtime, tier and optional volume.

## Endpoints

| Path | Binding or feature |
|---|---|
| `/` | Static assets from `public/` |
| `/api/info` | `vars`, `request.url` scheme, `CF-Connecting-IP` |
| `/api/kv` | KV put, get and list |
| `/api/d1` | D1 table, insert and select |
| `/api/r2` | R2 put, get and list |
| `/api/counter` | Durable Object with SQLite storage |
| `/api/queue` | Queue producer; the consumer writes the last message to KV |
| `/api/cron` | Cron trigger every minute; writes its last run to KV |
| `/api/ratelimit` | Rate limit, 20 requests per minute per client IP |
| `/api/secret` | Secrets Store secret `api-key` |
| `/api/cache` | Cache API |
| `/api/all` | Every check above; returns 500 if one fails |
| `/health` | Returns `ok` |

`wrangler.jsonc` also has an `observability` block. Cloudflare uses it at deploy time; angelcloud ignores it and logs a warning in the service log.

## Run locally

```sh
npm install
npm run dev
```

Open <http://localhost:8787>. Local Miniflare creates the KV, D1, R2, queue, Durable Object and rate-limit bindings on the fly.

Trigger the cron handler:

```sh
curl "localhost:8787/__scheduled?cron=*+*+*+*+*"
```

Start with `npx wrangler dev --test-scheduled` instead of `npm run dev` to expose the scheduled endpoint.

Type-check without deploying:

```sh
npm run check
```

## Deploy on angelcloud

The commands below use the full `abcli` from the [`backend`](../backend) repository. Replace the service name, tier and repository URL with your own:

```sh
abcli service create workerd-example \
  --runtime workerd \
  --tier <tier> \
  --repo <git-url-of-this-repository> \
  --build "npm install"

abcli volume create workerd-state --service workerd-example --size 1024
abcli env set workerd-example WORKERD_SECRET_API_KEY=example --secret WORKERD_SECRET_API_KEY
abcli service deploy workerd-example
```

- The volume gives the Durable Object and cached data somewhere to persist. Without it, stored data is lost when the service restarts.
- The secret is what `/api/secret` reads. Without it, the endpoint reports `"set": false`.
- To verify persistence, call `/api/counter` a few times, run `abcli service deploy workerd-example`, and call it again. The count should continue.

The runtime reads the `wrangler.jsonc` in the repository. The `workerd` runtime maps its bindings to per-service storage; there is no separate Wrangler account or Cloudflare deployment step.

To deploy on every push, add a webhook with your Git host's configuration (`abcli webhook create ...`) and point it at the service's deploy endpoint. The webhook path, secret and events are documented in the console's Webhooks tab and in the user documentation.

> `workerd` is a runtime, not an application: it has no fixed entrypoint, and its listen port comes from the service's `$PORT` (8787 when unset). Its persistent state lives in a volume mounted at `.wrangler`. See the runtime catalog's [`workerd` guide](../runtimes/catalog/workerd/README.md).

## Layout

| Path | Contents |
|---|---|
| `src/index.ts` | Worker: bindings, checks, Durable Object, queue consumer, cron and asset handler |
| `public/index.html` | Static page served through the `ASSETS` binding |
| `wrangler.jsonc` | Bindings, compatibility date, assets, Durable Object migration, cron trigger |
| `tsconfig.json` | TypeScript configuration for `wrangler` and `@cloudflare/workers-types` |

## Notes and limits

- `compatibility_date` is pinned in `wrangler.jsonc`; changing it can change runtime behavior. Test `/api/all` after a change.
- The Durable Object uses SQLite storage (`new_sqlite_classes`). Older Workers storage backends need a different migration.
- The Secrets Store binding is named `API_KEY`; the angelcloud environment variable that supplies it is `WORKERD_SECRET_API_KEY`. Check the runtime guide for the exact mapping in your platform version.
- Queue consumers and cron triggers run inside the service's cells. They stop when the service is stopped, and they are not a replacement for angelcloud scheduled jobs.
- The example is not a production application: it has no authentication, and its bindings use placeholder IDs for local development.

## Related repositories

| Repository | Role |
|---|---|
| `workerd-freebsd-build` | FreeBSD build and patch series for workerd |
| `runtimes` | `workerd` runtime definition and guide |
| `backend` | Control plane and `abcli` |
| `runner` | Builds and runs the cells |

## License

BSD-3-Clause. See [LICENSE](LICENSE).
