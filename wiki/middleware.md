# Middleware

Write **one** middleware function that works on every adapter (Express, Fastify, Koa, Hono, h3). Because `@thednp/rpc` runs each server-function dispatch inside a per-request context ([`RequestEvent`](./server-functions.md#the-requestevent-shape)), middleware written against `getRequestContext()` behaves identically regardless of the host framework — no per-framework rewrites.

## The Two Flavors

There are two places you can put logic, and they serve different purposes:

|                                  | Framework middleware (before `createRPCMiddleware()`)              | Universal middleware (inside a server function)                                   |
| -------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| **Where it runs**                | In the framework's own middleware chain, before the RPC endpoint   | Inside the request context, at the top of your server function                    |
| **What it can do**               | Read/modify the native request, short-circuit the whole route      | Read the normalized request, short-circuit the RPC response                       |
| **Who it talks to**              | Native framework APIs (`res.locals`, `ctx.state`, `c.set`, ...)    | `getRequestContext()`, `getRequestMeta()`, `sendResponse()`                       |
| **Write once for all adapters?** | No — each framework has its own API                                | **Yes** — the context API is identical everywhere                                 |
| **Best for**                     | Auth, sessions, body parsing, CSRF — the heavy official middleware | Cross-cutting RPC rules: per-function rate limiting, audit logging, feature flags |

**Recommended approach:** use your framework's **official** middleware for the heavy lifting (it's battle-tested and framework-idiomatic), then **wrap it** with a small universal adapter so your server functions can read the result from `locals` and short-circuit cleanly. `@thednp/rpc` gives you the structure (`locals`, `send`, `functionName`, `getRequestMeta`) and the docs to do this in ~10 lines per middleware.

> This page assumes you're familiar with the [request context](./server-functions.md#request-context-providerequestcontext-getrequestcontext).

## The `locals` Bridge

Every adapter maps your framework's per-request storage onto `event.locals`, so data written by official framework middleware is automatically visible inside server functions:

| Adapter | `locals` source  | Framework middleware writes to      | Example                                     |
| ------- | ---------------- | ----------------------------------- | ------------------------------------------- |
| Express | `res.locals`     | `res.locals.*`                      | `express-session` → `res.locals.user`       |
| Koa     | `ctx.state`      | `ctx.state.*`                       | `koa-session` → `ctx.state.user`            |
| h3      | `event.context`  | `event.context.*`                   | `defineEventHandler` + `event.context.user` |
| Fastify | `{}` (see below) | `request.*` (via `decorateRequest`) | `@fastify/auth` → `request.user`            |
| Hono    | `{}` (see below) | `c.set(...)` / `c.get(...)`         | Hono `c.set("user", ...)`                   |

> **Fastify & Hono**: these frameworks don't expose a framework-level "locals" object that `@thednp/rpc` can bridge directly, so `event.locals` starts empty for them. You have two options. Either read the values your middleware wrote through the native objects — Fastify `event.request.user` (see [types](./adapters.md#fastify)), Hono `(event.nativeEvent as import('hono').Context).get('user')` — or, better, skip the framework entirely and populate `event.locals` yourself from a [handler wrapper](#the-framework-agnostic-alternative-handler-wrappers), which behaves identically on all five adapters.

## Universal Middleware in Action

A typical universal middleware:

1. Reads the normalized request via `getRequestMeta(event)`.
2. Optionally branches on `event.functionName`.
3. Short-circuits with `sendResponse(status, body, headers)` when it needs to reject.
4. Otherwise stores data on `event.locals` for the rest of the dispatch to consume.

```ts
import {
  createServerFunction,
  getRequestContext,
  getRequestMeta,
  sendResponse,
} from "@thednp/rpc/server";

// A single rate-limit middleware — identical on all 5 adapters
export const rateLimit = (opts: { max: number; windowMs: number }) => {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return () => {
    const event = getRequestContext();
    const { ip } = getRequestMeta(event);

    // Per-function keys: distinguish authorized vs anonymous via locals.
    // `locals` is `Record<string, unknown>`, so narrow it to your own shape
    // before reaching in — reading `.user?.id` on it does not typecheck.
    const user = event.locals.user as { id?: string } | undefined;
    const key = user?.id ?? ip ?? "anonymous";

    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
      return; // allow
    }
    bucket.count += 1;
    if (bucket.count > opts.max) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      // Real status code + header, on every adapter
      sendResponse(
        429,
        { error: "Rate limit exceeded" },
        {
          "retry-after": String(retryAfter),
        },
      );
    }
  };
};

const limit = rateLimit({ max: 60, windowMs: 60_000 });

export const getProfile = createServerFunction("get-profile", async (signal, userId) => {
  limit(); // runs inside the request context
  // ... fetch the profile
});
```

### Short-Circuiting with `sendResponse`

The middleware returns the response **directly** with the given status, body, and headers — no `{ data }` wrapper, no 200. This works on every adapter:

| Adapter | `sendResponse(429, { error: '...' }, { 'retry-after': '30' })` becomes                                            |
| ------- | ----------------------------------------------------------------------------------------------------------------- |
| Express | `res.status(429).header('retry-after','30').send('{"error":"..."}')`                                              |
| Fastify | `reply.header('retry-after','30').status(429).send({ error: '...' })`                                             |
| Koa     | `ctx.set('retry-after','30'); ctx.status = 429; ctx.body = { error: '...' }`                                      |
| Hono    | `return c.body(JSON.stringify({ error: '...' }), 429, { 'content-type':'application/json', 'retry-after':'30' })` |
| h3      | `event.res.status = 429; event.res.headers.set('retry-after','30'); return { error: '...' }`                      |

After a `sendResponse`, the adapter skips its normal `{ data }` JSON send (same mechanism as `redirect`). Call it at most once per request.

## The Request Context API

### `getRequestContext()`

Returns the current [`RequestEvent`](./server-functions.md#the-requestevent-shape). Throws outside a request.

### `getRequestMeta(event)`

A normalized, adapter-agnostic view of the request — feature-detects the request shape (`originalUrl`/`url`/`path`, plain header map vs `Headers`-like) so you don't branch per framework:

```ts
const meta = getRequestMeta(getRequestContext());

meta.method; // "POST" (upper-cased)
meta.pathname; // "/__rpc/get-profile"
meta.search; // "?x=1" or ""
meta.searchParams; // URLSearchParams
meta.headers; // { host: '...', authorization: '...', ... } (lower-cased)
meta.host; // "localhost:5173"
meta.ip; // client IP when the framework exposes it
meta.protocol; // "http" | "https"
```

### `event.functionName`

The matched RPC function name for the request (e.g. `"get-profile"`). Handy for per-function rules — rate-limit buckets, audit logs, feature toggles — without parsing the URL yourself.

### `sendResponse(status, body, headers?)`

Context-level helper (import from `@thednp/rpc/server`) equivalent to `getRequestContext().send(status, body, headers)`. See [Short-Circuiting](#short-circuiting-with-sendresponse).

### `event.header(name, value)`

Stages a response header from anywhere inside the dispatch — a server function, a handler wrapper, middleware reading the context. The write lands in the host's response immediately, so it rides whatever the dispatch concludes with: the default `{ data }` JSON send, your own `send`/`redirect` short-circuit, the no-JS fallback's `303`, or an error response. Set semantics: one value per name, a later call replaces. An array value sends one header line per element (the `Set-Cookie` case — joining cookies with commas would not parse); an empty array sets nothing.

```ts
import { createServerFunction, getRequestContext } from "@thednp/rpc/server";

export const login = createServerFunction("login", async (signal, credentials) => {
  const session = await createSession(credentials);
  // Rides the fallback's 303 on a native form navigation, and the `{ data }`
  // JSON send on a stub fetch — the portable way to set a cookie.
  getRequestContext().header("Set-Cookie", `sid=${session.id}; HttpOnly; Path=/`);
  return { user: session.user };
});
```

Two cookies in one dispatch need one call with both lines — a second call
would replace the first:

```ts
getRequestContext().header("Set-Cookie", [
  `sid=${session.id}; HttpOnly; Path=/`,
  `theme=${theme}; Path=/`,
]);
```

## Wrapping Official Framework Middleware

### Express — session → `locals`

```ts
import session from "express-session";
import { createRPCMiddleware } from "@thednp/rpc/express";

app.use(session({ secret: "..." }));
// express-session writes req.session; copy it to res.locals so server
// functions can read it from event.locals without touching req
app.use((req, res, next) => {
  res.locals.user = req.session?.user;
  next();
});
app.use(createRPCMiddleware());
```

```ts
// server function — reads what the middleware populated
const { locals } = getRequestContext();
if (!locals.user) sendResponse(401, { error: "Unauthorized" });
```

### Koa — `ctx.state`

```ts
import { createRPCMiddleware } from "@thednp/rpc/koa";

app.use(async (ctx, next) => {
  ctx.state.user = ctx.session?.user; // koa-session
  await next();
});
app.use(createRPCMiddleware());
```

### h3 — `event.context`

```ts
import { createRPCMiddleware } from "@thednp/rpc/h3";
import { defineEventHandler } from "h3";

app.use((event, next) => {
  event.context.user = event.context.session?.user;
  return next();
});
app.use(createRPCMiddleware());
```

### Fastify — `decorateRequest` (no `locals` bridge)

```ts
import { createRPCMiddleware } from "@thednp/rpc/fastify";

app.decorateRequest("user", null);
app.addHook("preHandler", (request, _reply, done) => {
  request.user = request.session?.user; // @fastify/session
  done();
});
app.addHook("preHandler", createRPCMiddleware() as never);
```

```ts
// server function — Fastify keeps `locals` empty; read via native request
const event = getRequestContext();
const user = (event.request as { user?: unknown }).user;
```

### Hono — `c.set` / `c.get` (no `locals` bridge)

```ts
import { createMiddleware } from "hono/factory";
import { createRPCMiddleware } from "@thednp/rpc/hono";

app.use(
  "*",
  createMiddleware(async (c, next) => {
    c.set("user", c.req.header("x-user"));
    await next();
  }),
);
app.use("*", createRPCMiddleware() as never);
```

```ts
// server function — read via the native Hono Context
const { nativeEvent } = getRequestContext();
const user = (nativeEvent as import("hono").Context).get("user");
```

### The Framework-Agnostic Alternative: Handler Wrappers

The per-adapter recipes above each read from _somewhere different_, which means
five code paths to maintain and no coverage on Fastify/Hono. There is a better
default, and it comes from the part of the contract that actually matters:

> **`event.locals` is a mutable object that `@thednp/rpc` passes into the request
> context.** Anything that can reach the context can use it as a bag.

That holds identically on **all five adapters** — including Fastify, which has no
per-request store at all. Bridging to `res.locals` / `ctx.state` / `event.context`
is a convenience that makes _pre-dispatch framework middleware_ visible for free
on three adapters. It is a bonus, not the mechanism.

So: run a small wrapper around your handlers that resolves the per-request data
itself and stores it on `locals`. One implementation, no framework imports, and
it does not care whether the framework has a storage primitive.

```ts
// session.ts — works unchanged on Express, Fastify, Hono, Koa and h3
import { getRequestContext, getRequestMeta } from "@thednp/rpc/server";
// Types come from the main entry — `@thednp/rpc/server` re-exports the
// runtime surface, not `types.d.ts`, so `ServerFunctionInit` is not there.
import type { ServerFunctionInit } from "@thednp/rpc";

type Session = { id: string; role: "admin" | "user" } | null;

/** Attach a session to `event.locals` before the handler runs. */
export const withSession =
  <TInput, TResult>(handler: (signal: AbortSignal, input: TInput) => Promise<TResult>) =>
  async (signal: AbortSignal, input: TInput): Promise<TResult> => {
    const event = getRequestContext();
    // `locals` is always present (every adapter sets it, and it is non-optional
    // on RequestEvent), so there is nothing to guard here.
    event.locals.session = session;

    if (!event.locals.session) {
      // `getRequestMeta` normalises headers across all five adapters, including
      // Hono, whose native `Headers` live on `req.raw.headers`.
      const raw = getRequestMeta(event).headers.cookie;
      const cookie = Array.isArray(raw) ? raw.join("; ") : (raw ?? "");
      const token = readCookie(cookie, "sid");
      event.locals.session = token ? await verifySession(token) : null;
    }
    return handler(signal, input);
  };
```

```ts
// server.ts — no framework import anywhere
export const getProfile = createServerFunction(
  "get-profile",
  withSession(async (_signal, id: string) => {
    const { locals } = getRequestContext();
    const session = locals.session as Session;
    if (!session) throw new RPCError("Unauthorized", "UNAUTHORIZED");
    return loadProfile(id, session);
  }),
);
```

Reading is identical everywhere too, because it goes through the context rather
than the framework:

```ts
const user = getRequestContext().locals.session as Session;
```

**When to use which.** Keep using framework middleware when you already have
one and want it bridged for free — that is the point of `express-session` →
`res.locals`. Reach for a wrapper when you want **one** implementation across
every adapter, when you are on Fastify or Hono, or when the value is derived
rather than stored (a decoded JWT, a permissions lookup) and never existed as
framework state to begin with.

**The tradeoff to know about:** a wrapper runs _inside_ the dispatch, so it
executes per function call. Anything that must happen _before_ routing —
body parsing, CORS, rate limiting, request logging — still belongs in real
framework middleware registered ahead of `createRPCMiddleware()`. Use both: the
framework owns the request pipeline, the wrapper owns per-function data.

## Combinators

Since universal middleware is just a function that reads the context, composing several is plain function composition:

```ts
export const compose =
  (...middlewares: (() => void)[]) =>
  () => {
    for (const mw of middlewares) mw();
  };
```

Chain order matters: run **auth** before **rate limiting** so the rate limiter can key on `locals.user?.id` instead of falling back to IP.

## Observing Dispatches (`onDispatch`)

`onDispatch` is a middleware option, and it is the other half of the request context: universal middleware sees a function **from the inside**, and `onDispatch` sees every dispatch **from the outside** — after the response is settled, whatever the outcome.

```ts
import { createRPCMiddleware } from "@thednp/rpc/express";

const seen: DispatchContext[] = [];

app.use(
  createRPCMiddleware({
    onDispatch: (ctx) => {
      seen.push(ctx);
      if (ctx.outcome === "server-error") report(ctx);
    },
  }),
);
```

**The library retains nothing.** There is no buffer, no ring and no TTL — what you pass it to is the storage. That is deliberate: a library-owned buffer means rpc holding request data in memory for every consumer, whether or not they asked for it. A host with a logging pipeline needs nothing from us, and a host that does not want request data in memory does not get it.

Each record answers the questions you actually have when something fails:

| field                                                              |                                                                                                                 |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `id`                                                               | correlation id, **also on the failure body** so a caller can quote it                                           |
| `prefix` / `functionName` / `registeredNames`                      | which function was dispatched, and its siblings — this is what turns "Function not found" into "did you mean"   |
| `originTier`                                                       | which tier of the cross-origin rule decided the request: `origin`, `sec-fetch-site`, `headerless`, or `blocked` |
| `method` / `declaredMethod`                                        | the request method against the function's declared one                                                          |
| `declaredContentType` / `actualContentType` / `contentTypeMatched` | a `415` explained                                                                                               |
| `argShape`                                                         | the **shape** of the arguments, never their values                                                              |
| `status` / `outcome`                                               | `200`/`ok`, `4xx`/`client-error`, `5xx`/`server-error`                                                          |
| `error`                                                            | name, `code`, whether it was an `RPCError`, and the stack in development                                        |
| `durationMs`                                                       | how long it took                                                                                                |

### Args are described, not captured

`argShape` is the safety property, not a convenience. Args routinely carry passwords, API keys and personal data, so a record says `{a:number,password:string}` and never `"hunter2"`. It is bounded in depth and key count and cycle-safe, so a pathological input cannot make it allocate without limit.

### Two things to know

- **The correlation id appears on failure bodies only, and only when a hook is registered.** With nobody collecting, a new field in every production error body would be a change to the wire contract for no benefit — so with no hook the error body is byte-for-byte what it was.
- **A hook that throws is ignored.** A logging facility that takes down the request it is describing is strictly worse than one that loses a record.

A bounded in-memory store, if you want one, is a few lines on top — and it is _yours_, so the bound and the redaction policy are decisions you can see:

```ts
// A Map preserves insertion order, so the first key is always the oldest and
// eviction is one delete.
const records = new Map<string, DispatchContext>();

app.use(
  createRPCMiddleware({
    onDispatch: (ctx) => {
      records.delete(ctx.id);
      records.set(ctx.id, ctx);
      while (records.size > 200) {
        const oldest = records.keys().next();
        if (oldest.done) break;
        records.delete(oldest.value);
      }
    },
  }),
);
```

There is deliberately **no** such helper in the library. An earlier draft shipped one — a ring with a TTL — and it was cut, because a library-owned buffer is precisely the risk the hook exists to avoid. See [Security](./security.md) for why request data is worth being careful with.

## What NOT to Build

- **Body parsing / body limits** — the RPC middleware already reads the body before your function runs. Enforce limits with your framework's body parsers (`express.json({ limit })`, Fastify `bodyLimit`, `assertBodySize` in h3, Hono `body-limit`). See [Best Practices — Body Limits](./best-practices.md#body-limits).
- **Cookie parsing, `x-forwarded-for` expansion, full auth frameworks** — your framework's official middleware already does this better; wrap it as shown above.
- **Pre-dispatch HTTP middleware** (reject before the body is read) — not part of the core. If you need it, register framework middleware before `createRPCMiddleware()`.

> **Next:** [Native Form Fallback](./nojs-fallback.md) — making an RPC endpoint work as a no-JS `<form>` action (progressive enhancement).

---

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
