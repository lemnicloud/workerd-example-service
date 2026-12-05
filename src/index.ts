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
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (n INTEGER NOT NULL)");
  }

  increment(): number {
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT INTO hits (n) VALUES (1)");
    return sql.exec<{ total: number }>("SELECT COUNT(*) AS total FROM hits").one().total;
  }
}

type Check = (env: Env, url: URL, request: Request) => Promise<unknown>;

const checks: Record<string, Check> = {
  async info(env, url, request) {
    return {
      greeting: env.GREETING,
      url: request.url,
      clientIp: request.headers.get("CF-Connecting-IP"),
      runtime: navigator.userAgent,
    };
  },

  async kv(env, url) {
    const key = url.searchParams.get("key") ?? "hello";
    const value = url.searchParams.get("value") ?? `world at ${new Date().toISOString()}`;
    await env.KV.put(key, value);
    const keys = await env.KV.list();
    return { key, stored: await env.KV.get(key), keys: keys.keys.map((k) => k.name) };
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
    const object = await env.BUCKET.get(key);
    const listed = await env.BUCKET.list();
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
      const value = await env.API_KEY.get();
      return { set: true, length: value.length };
    } catch (e) {
      return { set: false, hint: "Set the variable WORKERD_SECRET_API_KEY on the service.", error: String(e) };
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
        } catch (e) {
          failed++;
          results[check] = { ok: false, error: String(e) };
        }
      }
      return Response.json({ ok: failed === 0, failed, results }, { status: failed ? 500 : 200 });
    }

    if (name && name in checks) {
      try {
        return Response.json(await checks[name](env, url, request));
      } catch (e) {
        console.error(`${name} failed:`, e);
        return Response.json({ error: String(e) }, { status: 500 });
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
      console.log(`queue ${batch.queue} received:`, message.body);
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, string>;
