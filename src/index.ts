import { DurableObject } from "cloudflare:workers";

interface Env {
  GREETING: string;
  ASSETS: Fetcher;
  KV: KVNamespace;
  DB: D1Database;
  BUCKET: R2Bucket;
  COUNTER: DurableObjectNamespace<Counter>;
  QUEUE: Queue<string>;
  LIMITER: RateLimit;
  API_KEY: SecretsStoreSecret;
}

// A Durable Object with SQLite storage: one counter per name.
export class Counter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY, n INTEGER NOT NULL)");
    if (!sql.exec("SELECT n FROM counter WHERE id = 1").toArray().length) {
      // Older deployments recorded a row per hit. Import the total once.
      sql.exec("CREATE TABLE IF NOT EXISTS hits (n INTEGER NOT NULL)");
      sql.exec("INSERT INTO counter (id, n) SELECT 1, COUNT(*) FROM hits");
    }
  }

  increment(): number {
    const sql = this.ctx.storage.sql;
    return sql.exec<{ n: number }>("UPDATE counter SET n = n + 1 WHERE id = 1 RETURNING n").one().n;
  }
}

type Check = (env: Env, url: URL, request: Request) => Promise<unknown>;

const checks: Record<string, Check> = {
  async info(env, url, request) {
    return {
      greeting: env.GREETING,
      url: url.origin + url.pathname,
      clientIp: request.headers.get("CF-Connecting-IP"),
      runtime: navigator.userAgent,
    };
  },

  async kv(env, url) {
    const key = url.searchParams.get("key") ?? "hello";
    const value = url.searchParams.get("value") ?? `world at ${new Date().toISOString()}`;
    await env.KV.put(key, value);
    const [stored, keys] = await Promise.all([env.KV.get(key), env.KV.list()]);
    return { key, stored, keys: keys.keys.map((k) => k.name) };
  },

  async d1(env) {
    await env.DB.exec("CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL)");
    await env.DB.prepare("INSERT INTO visits (at) VALUES (?)").bind(new Date().toISOString()).run();
    const { results } = await env.DB.prepare("SELECT id, at FROM visits ORDER BY id DESC LIMIT 5").all();
    const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM visits").first<number>("n");
    return { total, latest: results };
  },

  async r2(env, url) {
    const key = url.searchParams.get("key") ?? "note.txt";
    const value = url.searchParams.get("value") ?? `written at ${new Date().toISOString()}`;
    await env.BUCKET.put(key, value, { httpMetadata: { contentType: "text/plain" } });
    const [object, listed] = await Promise.all([env.BUCKET.get(key), env.BUCKET.list()]);
    return { key, stored: await object?.text(), size: object?.size, objects: listed.objects.map((o) => o.key) };
  },

  async counter(env, url) {
    const name = url.searchParams.get("name") ?? "default";
    const stub = env.COUNTER.get(env.COUNTER.idFromName(name));
    return { name, count: await stub.increment() };
  },

  async queue(env, url) {
    const message = url.searchParams.get("message") ?? `ping at ${new Date().toISOString()}`;
    await env.QUEUE.send(message);
    return { sent: message, lastConsumed: await env.KV.get("queue:last") };
  },

  async cron(env) {
    const last = await env.KV.get("cron:last");
    return { lastRun: last, note: last ? undefined : "The cron runs every minute; check again shortly." };
  },

  async ratelimit(env, url, request) {
    const key = request.headers.get("CF-Connecting-IP") ?? "anonymous";
    const { success } = await env.LIMITER.limit({ key });
    return { key, allowed: success };
  },

  async secret(env) {
    try {
      await env.API_KEY.get();
      return { set: true };
    } catch {
      return { set: false, hint: "Set the variable WORKERD_SECRET_API_KEY on the service." };
    }
  },

  async cache(env, url) {
    const cache = caches.default;
    const key = new Request(new URL("/cache-probe", url).toString());
    const hit = await cache.match(key);
    if (hit) {
      return { hit: true, body: await hit.text() };
    }
    const body = `cached at ${new Date().toISOString()}`;
    await cache.put(key, new Response(body, { headers: { "Cache-Control": "max-age=60" } }));
    return { hit: false, body };
  },
};

function diagnostic(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const name = url.pathname.match(/^\/api\/([a-z0-9]+)$/)?.[1];

    if (name === "all") {
      const results: Record<string, unknown> = {};
      let failed = 0;
      for (const [check, run] of Object.entries(checks)) {
        try {
          results[check] = { ok: true, result: await run(env, url, request) };
        } catch {
          failed++;
          results[check] = { ok: false, error: "Binding check failed" };
        }
      }
      return diagnostic({ ok: failed === 0, failed, results }, failed ? 500 : 200);
    }

    if (name && Object.hasOwn(checks, name)) {
      try {
        return diagnostic(await checks[name](env, url, request));
      } catch {
        console.error(`${name} binding check failed`);
        return diagnostic({ error: "Binding check failed" }, 500);
      }
    }

    if (url.pathname === "/health") {
      return new Response("ok");
    }

    // Anything else: static assets from public/, or their 404.
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env) {
    const at = new Date(controller.scheduledTime).toISOString();
    await env.KV.put("cron:last", at);
    console.log(`cron ${controller.cron} ran at ${at}`);
  },

  async queue(batch, env) {
    for (const message of batch.messages) {
      await env.KV.put("queue:last", JSON.stringify({ body: message.body, at: new Date().toISOString() }));
      console.log(`queue ${batch.queue} received a message`);
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, string>;
