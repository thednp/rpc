# Adapters

`@thednp/rpc` provides adapters for ExpressJS, Fastify, Hono, Koa, and h3. Each adapter needs its framework installed alongside `@thednp/rpc` (e.g. `pnpm add @thednp/rpc express`) — since 0.5.0 the main package carries no framework dependencies. Each adapter exports `attachRPC` for production and `attachVite` for development. Every adapter also exports `redirect` (typed for its native response object) for Post/Redirect/Get flows — see [Redirects](./server-functions.md#redirects-redirect). To write middleware that runs unchanged on every adapter, see [Middleware](./middleware.md).

All adapters dispatch requests against the **prefix-scoped** function map: `createRPCMiddleware({ rpcPrefix })` looks up functions registered under that prefix only (`getFunctionsForPrefix(rpcPrefix)`). This powers [Multi-Prefix Support](./multi-prefix-guide.md) — register separate middleware instances with different prefixes to route versioned/namespaced APIs.

All adapters have an example each, feel free to explore [examples](../examples).

## Re-exported Framework Types

Every adapter re-exports its framework's types so a **wrapper library** can annotate apps, requests, responses, `next` functions and middleware **without a direct dependency** on `express` / `fastify` / `hono` / `koa` / `h3`. Type-only — nothing is added to the emitted bundle.

The contract is uniform across all five:

| Adapter | App          | Request          | Response          | `next`        | Middleware            | Options / Hooks                                       |
| ------- | ------------ | ---------------- | ----------------- | ------------- | --------------------- | ----------------------------------------------------- |
| express | `ExpressApp` | `ExpressRequest` | `ExpressResponse` | `ExpressNext` | `ExpressMiddlewareFn` | `ExpressMiddlewareOptions` / `ExpressMiddlewareHooks` |
| fastify | `FastifyApp` | `FastifyRequest` | `FastifyReply`    | `FastifyNext` | `FastifyMiddlewareFn` | `FastifyMiddlewareOptions` / `FastifyMiddlewareHooks` |
| hono    | `HonoApp`    | `HonoRequest`    | `HonoResponse`    | `HonoNext`    | `HonoMiddlewareFn`    | `HonoMiddlewareOptions` / `HonoMiddlewareHooks`       |
| koa     | `KoaApp`     | `KoaRequest`     | `KoaResponse`     | `KoaNext`     | `KoaMiddlewareFn`     | `KoaMiddlewareOptions` / `KoaMiddlewareHooks`         |
| h3      | `H3App`      | `H3Request`      | `H3Response`      | `H3Next`      | `H3MiddlewareFn`      | `H3MiddlewareOptions` / `H3MiddlewareHooks`           |

`RequestDetails` and `ResponseDetails` — the normalized request/response shapes the adapters use internally — are exported from **every** adapter, so one helper can be written across all five frameworks.

Earlier names still resolve and are not deprecated: `Express`, `Fastify`, `Hono`, `Koa`, `H3Event`, `HonoContext`, `HonoMiddlewareHandler`, `KoaContext`, `H3Middleware`. `H3App` predates the convention and is the canonical name for h3; `Express`/`Fastify`/`Hono`/`Koa` are the original names, kept alongside the newer `<Fw>App` aliases.

> Frameworks do not line up one-to-one, so a few entries are aliases of the same underlying type: h3's request _is_ its event (`H3Request` = `H3Event`), Koa's request is reached through its context (`KoaRequest` = `KoaContext`), and `FastifyResponse` is an alias of `FastifyReply`.

`tests/adapter-exports.test.ts` guards this contract by asserting the required names are present in each adapter's emitted declaration — type-only exports are erased from the `.mjs`, so a runtime check cannot see them.

## Options every adapter shares

`createRPCMiddleware` takes the same options whichever adapter it is mounted on, so anything below applies to all five:

| option                     | default                         |                                                                                                                                         |
| -------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `rpcPrefix`                | `"__rpc"`                       | the URL prefix this instance dispatches under; see [Multi-Prefix](./multi-prefix-guide.md)                                              |
| `origin`                   | `"self"`                        | cross-origin policy, **on by default**; see [Security](./security.md#origin-validation)                                                 |
| `allowHeaderless`          | `false`                         | permit requests carrying neither `Origin` nor `Sec-Fetch-Site` (curl, native clients)                                                   |
| `bodyLimit`                | `10485760` (10 MiB)             | cap on the bodies rpc reads itself; `0` disables. See [Body Size Limits](#body-size-limits)                                             |
| `onDispatch`               | —                               | called once per dispatch with a redacted `DispatchContext`; see [Observing Dispatches](./middleware.md#observing-dispatches-ondispatch) |
| `serverFiles` / `scanRoot` | `"exact"` / `<root>/src/api`    | lazy production scan, used only on the first request                                                                                    |
| `method` / `contentType`   | `"POST"` / `"application/json"` | per-function, not per-middleware — see [Server Functions](./server-functions.md)                                                        |

`onDispatch` and `bodyLimit` are the two that changed most in 0.4.0. The first is new; the second replaced a path that had no cap at all.

## Behind a reverse proxy

Applies to all five adapters, because the origin check does. rpc compares the
request's `Origin` against its `Host` header — **host and port** — and never
consults a forwarded header. So:

**Preserve `Host`.** A proxy that rewrites it to an internal name makes every
check fail, and the symptom is a bare `403 {"error":"Forbidden"}` with no other
clue. This is easy to trip over because rewriting `Host` is the common default:

- `http-proxy-middleware` — `changeOrigin` defaults to **`true`**
- Vite `preview.proxy` — needs **`changeOrigin: false`** for this reason
- nginx — `proxy_set_header Host $proxy_host;` rewrites it; use `$host`

The `Host` the client asked for is also the host the check _should_ be judging,
so preserving it is the correct configuration rather than a workaround.

**Or name the public origins.** Where the ingress cannot preserve `Host`:

```ts
createRPCMiddleware({ origin: ["https://app.example.com", "https://admin.example.com"] });
```

An array _widens_ `"self"` rather than replacing it, so naming an extra origin
can never lock you out of your own site. This is the supported shape for a
rewritten `Host`, and it records what you trust rather than switching the check
off with `allowHeaderless: true`.

**TLS termination needs nothing.** The scheme is not part of the comparison, so
a browser sending `https://app.example.com` to a server that sees `http://` is
still self. Only _default_ ports are normalised, so `https://app.example.com:443`
matches `Host: app.example.com` but `:8443` does not.

See [Security — Origin Validation](./security.md).

## Common Pattern

All adapters share the same two-function API:

```ts
import { attachRPC, attachVite } from "@thednp/rpc/<adapter>";

// Production: mount RPC middleware
await attachRPC(app);

// Development: mount RPC + Vite middleware
attachVite(app, vite);
```

## Express

### Installation

```bash
// npmjs registry
pnpm add @thednp/rpc express
```

> See [Getting Started](./getting-started.md) for other package managers.

### Usage

```ts
// server.ts
import express from "express";
import { attachRPC, attachVite } from "@thednp/rpc/express";
import { createServer } from "vite";

const app = express();
const isDev = process.env.NODE_ENV !== "production";

if (isDev) {
  const vite = await createServer({ server: { middlewareMode: true } });
  attachVite(app, vite);
} else {
  await attachRPC(app);
  app.use(express.static("dist"));
}

app.listen(3000);
```

### Body Size Limits

Register the body parser with a size limit before mounting RPC (see [examples/express/server.js](../examples/express/server.js)):

```ts
app.use(express.json({ limit: 1024 * 1024 })); // 1 MB
```

> Since 0.4.0 rpc also enforces a **10 MiB default** of its own on the
> paths it reads itself (`bodyLimit`). Registering a framework parser does
> not replace it — a framework parser only limits the content types it
> claims. Full per-adapter table, including which paths rpc's cap actually
> covers, in [Security — Body Size Limits](./security.md#body-size-limits).

## Fastify

### Installation

```bash
// npmjs registry
pnpm add @thednp/rpc fastify
```

> See [Getting Started](./getting-started.md) for other package managers.

### Usage

```ts
// server.ts
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { attachRPC, attachVite } from "@thednp/rpc/fastify";
import { createServer } from "vite";

const fastify = Fastify({ logger: true });
const isDev = process.env.NODE_ENV !== "production";

if (isDev) {
  const vite = await createServer({ server: { middlewareMode: true } });
  attachVite(fastify, vite);
} else {
  await attachRPC(fastify);
  fastify.register(fastifyStatic, { root: "dist" });
}

fastify.listen({ port: 3000 });
```

### Body Size Limits

Set `bodyLimit` when creating the Fastify instance (see [examples/fastify/server.js](../examples/fastify/server.js)):

```ts
const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 }); // 1 MB
```

### `viteMiddleware`

For custom Vite setups, `viteMiddleware(vite)` returns an `onRequest` hook handler that streams Vite's middleware stack using `reply.hijack()`:

```ts
import { createServer } from "vite";
import { viteMiddleware } from "@thednp/rpc/fastify";

const vite = await createServer({ server: { middlewareMode: true } });
fastify.addHook("onRequest", viteMiddleware(vite));
```

This is the same pattern as h3 and Hono's `viteMiddleware` — all three adapters export a standalone middleware factory for custom setups. Express does not need it — mount `vite.middlewares` directly as Connect/Express middleware.

> Since 0.4.0 rpc also enforces a **10 MiB default** of its own on the
> paths it reads itself (`bodyLimit`). Registering a framework parser does
> not replace it — a framework parser only limits the content types it
> claims. Full per-adapter table, including which paths rpc's cap actually
> covers, in [Security — Body Size Limits](./security.md#body-size-limits).

## Hono

### Installation

```bash
// npmjs registry
pnpm add @thednp/rpc hono
```

> See [Getting Started](./getting-started.md) for other package managers.

### Usage

```ts
// server.ts
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { attachRPC, attachVite } from "@thednp/rpc/hono";
import { createServer } from "vite";

const app = new Hono();
const isDev = process.env.NODE_ENV !== "production";

if (isDev) {
  const vite = await createServer({ server: { middlewareMode: true } });
  attachVite(app, vite);
} else {
  await attachRPC(app);
  app.use("*", serveStatic({ root: "./dist" }));
}

export default app;
```

### Body Size Limits

Add the built-in `bodyLimit` middleware from `hono/body-limit` (see [examples/hono/server.js](../examples/hono/server.js)):

```ts
import { bodyLimit } from "hono/body-limit";

app.use("*", bodyLimit({ maxSize: 1024 * 1024 })); // 1 MB
```

rpc's own `bodyLimit` covers declared-JSON on Hono as well as every other
content type — the two are equivalent here, and `hono/body-limit` composes
rather than replaces. There are exactly two cases where rpc's cap cannot apply,
because the body is already in memory before the RPC middleware sees it: under
`@hono/node-server`, which decodes onto `c.env.incoming`, and when a host
middleware has already read the body and left it in `c.req.bodyCache`. In both,
the host's own limit is what bounds the upload. See
[Security — Body Size Limits](./security.md#body-size-limits).

### Header Fallback

`getRequestMeta` reads `req?.raw?.headers` as a fallback when `req?.headers` is undefined. This matches Hono's internal request structure where native `Headers` live on `req.raw`. If you use custom Hono middleware that replaces `req.raw`, ensure headers are still accessible at `req.raw.headers`.

> Since 0.4.0 rpc also enforces a **10 MiB default** of its own on the
> paths it reads itself (`bodyLimit`). Registering a framework parser does
> not replace it — a framework parser only limits the content types it
> claims. Full per-adapter table, including which paths rpc's cap actually
> covers, in [Security — Body Size Limits](./security.md#body-size-limits).

## Koa

### Installation

```bash
// npmjs registry
pnpm add @thednp/rpc koa koa-body
```

> See [Getting Started](./getting-started.md) for other package managers.

### Usage

Body parser must be registered before the RPC middleware:

```ts
// server.ts
import Koa from "koa";
import { koaBody } from "koa-body";
import serve from "koa-static";
import { attachRPC, attachVite } from "@thednp/rpc/koa";
import { createServer } from "vite";

const app = new Koa();
const isDev = process.env.NODE_ENV !== "production";

// Body parser must come before RPC middleware
app.use(koaBody({ jsonLimit: 1024 * 1024 })); // 1 MB

if (isDev) {
  const vite = await createServer({ server: { middlewareMode: true } });
  attachVite(app, vite);
} else {
  await attachRPC(app);
  app.use(serve("dist"));
}

app.listen(3000);
```

### Body Size Limits

Set `jsonLimit` on `koa-body` (see [examples/koa/server.js](../examples/koa/server.js)):

```ts
app.use(koaBody({ jsonLimit: 1024 * 1024 })); // 1 MB
```

---

> Since 0.4.0 rpc also enforces a **10 MiB default** of its own on the
> paths it reads itself (`bodyLimit`). Registering a framework parser does
> not replace it — a framework parser only limits the content types it
> claims. Full per-adapter table, including which paths rpc's cap actually
> covers, in [Security — Body Size Limits](./security.md#body-size-limits).

## h3

### Installation

```bash
// npmjs registry
pnpm add @thednp/rpc h3
```

> See [Getting Started](./getting-started.md) for other package managers.

### Usage

```ts
// server.ts
import { H3 } from "h3";
import { serveStatic, toNodeListener } from "h3/node";
import { attachRPC, attachVite } from "@thednp/rpc/h3";
import { createServer } from "node:http";
import { createServer as createViteServer } from "vite";

const app = new H3();
const isDev = process.env.NODE_ENV !== "production";

if (isDev) {
  const vite = await createViteServer({ server: { middlewareMode: true } });
  attachVite(app, vite);
} else {
  await attachRPC(app);

  // Static assets served via h3 serveStatic
  app.use(async (event) => {
    return serveStatic(event, {/* ... */});
  });
}

// Start HTTP server
createServer(toNodeListener(app)).listen(3000);
```

### Body Size Limits

Cap request bodies with h3's native `bodyLimit(limit)`, which swaps `event.req` for a bounded stream so the cap is enforced _while_ the body streams rather than after buffering it. Both enforcement paths answer `413 Payload Too Large` — the up-front `Content-Length` check, and the mid-read check for chunked bodies, which the adapter surfaces out of its dispatch `try` rather than reporting as a `500`. See [Best Practices — Body Limits](./best-practices.md#body-limits) for the pattern and the extracted `middleware/bodyLimit.js` in the [h3 example](../examples/h3/middleware/bodyLimit.js).

### Static Assets

The h3 example serves built assets from `dist/client` with an extracted `middleware/serveStatic.js` (aliases h3's `serveStatic` from `h3/node`, adds `Content-Length`, `Last-Modified` and `Cache-Control: public, max-age=31536000, immutable`), registered **after** `createRPCMiddleware()` so asset requests never reach server functions and missing files fall through to the SSR handler.

### Serverless

Serverless environments (Netlify, Vercel, Cloudflare Workers with Node compat, etc.) work with any adapter via the same `createRPCMiddleware` factory. Two rules keep deployments crash-free:

**1. Import `defineConfig` from `@thednp/rpc/config`, never from the main entry.**

`@thednp/rpc` is a Vite plugin and statically imports Vite. A serverless function bundle that transitively imports the main entry (e.g. via `rpc.config.ts` using `defineConfig`) emits a `require("vite")` at cold start — where Vite isn't installed — and crashes with `Cannot find module 'vite'`. The `/config` subpath has zero dependencies:

```ts
// rpc.config.ts
import { defineConfig } from "@thednp/rpc/config";

export default defineConfig({ rpcPrefix: "@demo" });
```

**2. Set the prefix in `src/api/server.ts`, before any `createServerFunction` call.**

ESM static imports are hoisted — `import "./src/api/server.ts"` in your function file executes before any `await loadRPCConfig()` returns. Setting the prefix at the top of the server module itself guarantees every function registers correctly regardless of import order:

```ts
// src/api/server.ts
import { createServerFunction, setGlobalPrefix } from "@thednp/rpc/server";
import cfg from "../rpc.config.ts";
setGlobalPrefix(cfg.rpcPrefix);

export const sayHi = createServerFunction("say-hi", async (signal, prop) => {
  // do your thing
});
```

The function handler then imports the server module and mounts middleware with the same config:

```ts
// netlify/functions/rpc.ts
import serverless from "serverless-http";
import { createRPCMiddleware } from "@thednp/rpc/express";
import "../../src/api/server.ts";
import cfg from "../../rpc.config.ts";

const rpc = createRPCMiddleware({ rpcPrefix: cfg.rpcPrefix });
// ... stack + handler
export const handler = serverless(app);
```

See the working example in [demo/netlify/functions/rpc.ts](../demo/netlify/functions/rpc.ts). For Netlify specifically, `[functions] external_node_modules = ["vite"]` in `netlify.toml` keeps Vite out of the function zip as a size optimization.

> **Next:** [Security](./security.md) — the threats the framework handles for you and what it expects you to own.

---

> Since 0.4.0 rpc also enforces a **10 MiB default** of its own on the
> paths it reads itself (`bodyLimit`). Registering a framework parser does
> not replace it — a framework parser only limits the content types it
> claims. Full per-adapter table, including which paths rpc's cap actually
> covers, in [Security — Body Size Limits](./security.md#body-size-limits).

## Table of Contents

- [Quick Start](./quickstart.md) — Rebuild the Express SSR example from `create-vite` in under a minute
- [Getting Started](./getting-started.md) — Installation and quick start
- [Configuration](./configuration.md) — Configuration reference
- [Server Functions](./server-functions.md) — Creating server functions
- [Multi-Prefix Support](./multi-prefix-guide.md) — Parallel RPC instances with versioned/namespaced prefixes
- [Middleware](./middleware.md) — Universal middleware via the request context
- [Native Form Fallback](./nojs-fallback.md) — Making RPC endpoints work as a no-JS `<form>` action (progressive enhancement)
- [Client Usage](./client-usage.md) — Client-side usage
- [Wire Protocol](./wire-protocol.md) — The HTTP contract behind the generated clients (curl debugging)
- [Adapters](./adapters.md) — Framework adapters
- [Security](./security.md) — Security hardening
- [Comparison](./comparison.md) — How the cross-origin/CSRF boundary compares to Next.js Server Actions, TanStack Start, SvelteKit, and tRPC
- [Best Practices](./best-practices.md) — Tips and best practices
