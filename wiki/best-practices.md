# Best Practices

Production patterns for authentication, validation, body limits, rate limiting, and CSRF protection — and what `@thednp/rpc` deliberately leaves to you.

## @thednp/rpc is a Transport Pipe

The best thing to do **first** is to understand `@thednp/rpc` is that it only handles **transport** and **serialization**.

It does not provide:

- Caching
- Authentication
- State management
- Retry logic

Use dedicated tools for these concerns.

**Two of these used to be on that list, and as of 0.4.0 they are not.** The framing
above is still true of the four above; it is no longer true of:

- **Input validation** — built in via [`schema`](#input-validation). Any [Standard
  Schema](https://standardschema.dev/) (zod, valibot, arktype, effect) or rpc's dependency-free builder,
  enforced in the dispatch _before_ the handler is entered, on **both** the HTTP
  path and a direct call. It is opt-in — a function without a `schema` is
  validated by nothing — but the machinery is rpc's, not yours. See
  [Server Functions — Input Validation](./server-functions.md#input-validation)
  for what it does and does not do, including why a root array is refused.
- **Request limits** — built in via `bodyLimit`, a **10 MiB default** enforced
  while the body is _streamed_, not after it is buffered. See
  [Body Limits](#body-limits) for the per-adapter table, including the two paths
  that cannot be capped because the body is already read.

**Authentication is still yours**, deliberately: it belongs in middleware
registered _before_ `createRPCMiddleware()` — see [Authentication](#authentication).
**Caching is still yours** too, and the intended answer is TanStack Query rather
than a hand-rolled cache — see [Client-Side Caching](#client-side-caching).

**Two of these used to be on that list, and as of 0.4.0 they are not.** The framing
above is still true of the four that remain; it is no longer true of:

- **Input validation** — built in via [`schema`](#input-validation). Any Standard
  Schema (zod, valibot, arktype, effect) or rpc's dependency-free builder, enforced
  in the dispatch _before_ the handler is entered, on **both** the HTTP path and a
  direct call. It is opt-in — a function without a `schema` is validated by nothing
  — but the machinery is rpc's, not yours. See [Server Functions — Input
  Validation](./server-functions.md#input-validation) for what it does and does not
  do, including why a root array is refused.
- **Request limits** — built in via `bodyLimit`, a **10 MiB default** enforced
  while the body is _streamed_, not after it is buffered. See [Body Limits](#body-limits)
  for the per-adapter table, including the two paths that cannot be capped because
  the body is already read.

**Authentication is still yours**, deliberately: it belongs in middleware registered
_before_ `createRPCMiddleware()` — see [Authentication](#authentication). **Caching is
still yours** too, and the intended answer is TanStack Query rather than a hand-rolled
cache — see [Client-Side Caching](#client-side-caching).

## Client-Side Caching

All major frameworks have a `@tanstack/<framework>-query` made by [Tanstack](https://tanstack.com/) to cover all needs except validation and authentication.

The full `@tanstack/react-query` integration example (including wiring `cancel()` to the query signal) lives in [Client Usage — @tanstack/react-query Integration](./client-usage.md).

## AbortSignal Best Practices

Always check `signal.aborted` or call `signal.throwIfAborted()` in long-running server functions — especially inside loops, where a step may take a while and the client may have already cancelled. The full pattern is in [Server Functions — AbortSignal](./server-functions.md#abortsignal).

## Input Validation

Client-provided data is untrusted — always validate before use. There are three shapes, and picking the wrong one is a common mistake:

- **Pass a `schema`** → validated by the middleware _before the handler is entered_; a bad input is a `422` and your code is never called with it. Accepts any [Standard Schema](https://standardschema.dev) (zod, valibot, arktype, effect) or rpc's dependency-free `schema()`. Production keeps each issue's `path` and any `hint` you wrote, and drops the validator library's `message` — see [What a rejection looks like](./server-functions.md#what-a-rejection-looks-like) for why. This is the default choice for JSON endpoints — [Server Functions — Input Validation](./server-functions.md#input-validation)
- **Return `{ error: ... }`** → arrives as resolved `data` (no rejection), so the client can type-narrow on the outcome. Right for a result the client should _render_ (a nojs `<form>` re-rendering field errors, a multi-step flow) rather than a client bug you want stopped at the boundary — [Validation as data](./server-functions.md#validation-as-data)
- **Throw `new RPCError(msg, code, data)`** → client's `data` promise rejects with the message. **Server-side failures only** — never for expected user-facing problems — [Server Functions — Typed Errors](./server-functions.md#typed-errors-rpcerror)

Note that the first two are not interchangeable: `schema` gives you a `422` (transport error, promise rejects) and returning `{ error }` gives you a `200` (resolved value). Migrating one to the other changes the client's control flow, not just its body.

## Authentication

> Never add auth hooks inside server functions.

Use authentication middleware **before** `createRPCMiddleware()`.

```ts
app.use(authMiddleware);
app.use(createRPCMiddleware());
```

> To read what auth middleware populated from inside a server function — on **any** adapter — see [Middleware — The `locals` Bridge](./middleware.md#the-locals-bridge). The request context maps framework storage (`res.locals`, `ctx.state`, `event.context`) onto `event.locals` automatically.

### Basic Authorization

A typical auth middleware reads credentials from the request, validates them, and sets `req.user`:

```ts
// Express
const authMiddleware = (req, res, next) => {
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (!token) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    req.user = verifyToken(token); // { id, role, ... }
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized" });
  }
};
```

> In your production apps, **use best solutions** provided by server of your choice. The above code is only to showcase how to wire pieces together.

### Per-Function Authorization

When some server functions should be public and others require authentication, use `createMiddleware` with a handler that inspects the function name:

```ts
import type { Request } from "express";
import { createMiddleware } from "@thednp/rpc/express";
import { loadRPCConfig } from "@thednp/rpc";

const publicFns = new Set(["login", "register", "publicData"]);
const config = await loadRPCConfig();

// use a type to better describe your requests
type UserRequest = Request & {
  user: YourUserType;
};

const rpcAuthz = createMiddleware({
  rpcPrefix: config.rpcPrefix,
  handler: async (req: UserRequest, res, next) => {
    const url = new URL(req.url, "http://localhost").pathname;
    const fnName = url.replace(config.rpcPrefix, "");
    const user = req.user; // set by earlier auth middleware

    // Allow public functions through
    if (publicFns.has(fnName)) return next();

    // Reject unauthenticated
    if (!user) {
      res.statusCode = 401;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    next();
  },
});
```

Wire it between auth and the RPC handler:

```ts
app.use(authMiddleware); // sets req.user
app.use(rpcAuthz); // per-function guard
app.use(createRPCMiddleware());
```

For role-based access, extend with a map:

```ts
const roleAccess: Record<string, string[]> = {
  deleteUser: ["admin"],
  updateProfile: ["user", "admin"],
};

if (!user || !roleAccess[fnName]?.includes(user.role)) {
  // 401 or 403
}
```

## Body Limits

Since 0.4.0 rpc enforces a **10 MiB default cap** of its own on the paths it
reads, so a framework parser is complementary rather than required. Set
`bodyLimit` to change it, or `bodyLimit: 0` to defer entirely to the host.
See [Security — Body Size Limits](./security.md#body-size-limits) for which paths
rpc's cap covers per adapter, and for the measurement showing why a framework
limit alone is not sufficient.

In most cases you should still set your framework's body-parser middleware:

```ts
// Express
import express from "express";
const app = express();
app.use(express.json({ limit: 1024 * 1024 })); // or "1mb"
app.use(createRPCMiddleware());
```

```ts
// Fastify
import Fastify from "fastify";

const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 }); // "1MB"
```

```ts
// Hono
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

const app = new Hono();
app.use("*", bodyLimit({ maxSize: 1024 * 1024 })); // 1MB
```

```ts
// Koa
import Koa from "koa";
import { koaBody } from "koa-body";

const app = new Koa();
app.use(koaBody({ jsonLimit: 1024 * 1024 })); // 1MB
```

```ts
// h3
import { H3, assertBodySize } from "h3";

const app = new H3();

// Cap the body with h3's native stream limit — it swaps `event.req` for a
// bounded stream, so the cap is enforced *while* the body streams (never
// buffered in full) and the RPC `readBody` can still consume it afterwards.
const MAX_BODY_SIZE = 1024 * 1024; // 1MB

app.use(assertBodySizeMiddleware(MAX_BODY_SIZE));
app.use(createRPCMiddleware(options));
```

`h3` exports `bodyLimit(limit)` as ready-made middleware — `app.use(bodyLimit(MAX_BODY_SIZE))` is equivalent and is what the example uses. It enforces the cap on two paths, and both now surface as **`413 Payload Too Large`**:

| Request                                       | When the limit trips              | Response |
| --------------------------------------------- | --------------------------------- | -------- |
| Sends an honest `Content-Length` over the cap | up front, before rpc runs         | `413`    |
| Chunked / unknown length                      | mid-read, inside the RPC dispatch | `413`    |

That second path is why the try/catch below is only a belt-and-braces guard, and why the h3 adapter forwards h3's own `4xx` out of its dispatch `try` instead of flattening everything to a `500`. If you write your own wrapper, keep it — it is what covers the up-front case without depending on h3's own error type:

```ts
app.use(async (event, next) => {
  try {
    assertBodySize(event, MAX_BODY_SIZE);
  } catch {
    event.res.status = 413;
    return { error: "Payload Too Large" };
  }
  return next();
});
```

> A complete, extracted implementation lives in the [h3 example](../examples/h3/middleware/bodyLimit.js) (`middleware/bodyLimit.js`). Do **not** iterate `for await over event.req` to count bytes before forwarding — that consumes the request stream and the RPC `readBody` will then fail with `Body is unusable`.

In other cases, your custom [server app](../examples/ssr/http-express.ts) can use the middleware below. A working implementation ships in the [SPA example](../examples/spa/body-limit.ts) (`body-limit.ts`) — treat it as the reference.

Enforce the cap **while the stream is being read**. Reading the whole body with `readBody` first and then checking the size still buffers an oversized body in memory, which is exactly what a body limit should prevent. Three details matter, and each one is a bug if you skip it:

1. **Stop buffering the moment the cap is crossed.** This is the guarantee that matters: nothing past the cap is retained, so memory stays bounded no matter how large the upload. Don't `res.end()` + `req.destroy()` on the spot and consider it done — a client that is still streaming isn't reading your response, so closing the socket with unread request data makes Node emit `RST` and the client never learns why. Draining the remainder before responding gets a clean `413` across for moderately oversized requests; a very large upload may still see a reset, which is normal and acceptable (the client learns the upload failed either way). Bound the discard with a ceiling so it can't become an unbounded slowloris.
2. **Parse the body before handing it on.** `req.body` must hold what the adapter's `readBody` would have produced, or every JSON function receives a raw string instead of parsed arguments.
3. **Don't treat `content-length` as the gate.** It is attacker-controlled and absent entirely under `Transfer-Encoding: chunked`, so it is only a cheap early reject. The running byte total is the actual enforcement.

```ts
// SSR (custom node:http server with Vite middleware mode) and SPA proxy alike
const MAX_BODY_SIZE = 1024 * 1024; // 1MB
const MAX_DRAIN_SIZE = MAX_BODY_SIZE * 32; // ceiling on the post-reject discard

const bodyLimit = (req, res, next) => {
  // Cheap early reject only — absent for chunked requests, and client-supplied.
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_BODY_SIZE) {
    res.statusCode = 413;
    res.end("Payload Too Large");
    return;
  }

  const chunks = [];
  let size = 0;
  let drained = 0;
  let tooLarge = false;

  req.on("data", (chunk) => {
    drained += chunk.length;
    if (tooLarge) {
      // Past the cap: keep draining so the 413 is deliverable, but not forever.
      if (drained > MAX_DRAIN_SIZE) req.destroy();
      return;
    }
    size += chunk.length;
    if (size > MAX_BODY_SIZE) {
      tooLarge = true;
      chunks.length = 0; // release what we hold; the verdict is already decided
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", () => {
    if (tooLarge) {
      res.statusCode = 413;
      res.end("Payload Too Large", () => req.destroy());
      return;
    }
    const raw = Buffer.concat(chunks).toString();
    const contentType = req.headers["content-type"]?.toLowerCase() || "";
    // Mirror the adapters' readBody so the RPC middleware gets the same shape.
    if (contentType.includes("multipart/form-data")) {
      req.body = { raw };
    } else if (contentType.includes("urlencoded")) {
      req.body = Object.fromEntries(new URLSearchParams(raw));
    } else if (contentType.includes("json")) {
      try {
        req.body = JSON.parse(raw);
      } catch {
        req.body = raw;
      }
    } else {
      req.body = raw;
    }
    next();
  });
};
```

For SPA you can make use of the vite runtime [proxy](../examples/spa/vite.config.ts) — mount the middleware above ahead of the RPC middleware:

```ts
// SPA (dedicated RPC proxy server)
app.use(bodyLimit);
app.use(createRPCMiddleware(options));
```

## Rate Limiting

Throttle RPC endpoints like any other route — rate limiting is the host's responsibility:

> For **per-function** rules (e.g. tighter limits on expensive endpoints) that work identically on all adapters, write a universal middleware against the request context — it can read `event.functionName`, `getRequestMeta(event).ip`, and `event.locals.user` to key the bucket. See [Middleware](./middleware.md#universal-middleware-in-action).

```ts
// Express
import { rateLimit } from "express-rate-limit";

app.use(
  "/__rpc",
  rateLimit({
    windowMs: 60 * 1000, // 1 minute
    limit: 60, // 60 requests per window
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }),
);
app.use(createRPCMiddleware());
```

```ts
// Fastify
import rateLimit from "@fastify/rate-limit";

await app.register(rateLimit, { max: 60, timeWindow: "1 minute" });
```

```ts
// Hono
import { rateLimiter } from "hono-rate-limiter";

app.use("/__rpc/*", rateLimiter({ windowMs: 60_000, limit: 60 }));
```

```ts
// Koa
import { rateLimit } from "koa2-ratelimit";

app.use(rateLimit.middleware({ interval: { min: 1 }, max: 60 }));
```

## Origin / CSRF Protection

Cross-origin protection is **on by default**: with no `origin` option, the request's origin must match the server's own host and port. You only need to configure `origin` when your endpoints are reachable from more than one public origin, and `allowHeaderless: true` only for non-browser clients (`curl` and server-to-server calls), which send no browser provenance and are otherwise `403`. A browser's native `<form>` navigation sends `Origin`, so the built-in no-JS fallback is checked normally. See [Security → Origin Validation](./security.md#origin-validation).

### Option A: `origin` middleware option

When your RPC endpoints are reachable from more than one public origin (e.g. a sibling subdomain, or an app plus an admin panel), pass an **allowlist array** to `createRPCMiddleware()`:

```ts
app.use(
  createRPCMiddleware({
    origin: ["https://app.example.com", "https://admin.example.com"],
  }),
);
```

A single string still works and is equivalent to a one-element array:

```ts
app.use(createRPCMiddleware({ origin: "https://app.example.com" }));
```

The list **extends** the default rather than replacing it, so your own origin keeps working alongside
the entries — naming an extra origin can never lock you out of your own site. An untrusted `Origin` is
rejected with `403 Forbidden`, and matching is exact, so a lookalike host such as
`https://app.example.com.evil.com` never matches.

When `Origin` is absent, the rule falls back to `Sec-Fetch-Site` and allows only `same-origin` or `none`
— so a proxy or CDN that strips `Origin` cannot silently turn the check into a no-op. That tier applies
whether or not you configured `origin`: `"self"` is the default, not the absence of one.

Requests carrying **neither** header — `curl`, native apps, most server-to-server clients — are `403`
until you opt in with `allowHeaderless: true`. This is the one place 0.4.0 breaks an existing
deployment, and it is deliberate: a headerless POST is indistinguishable on the wire from a cross-site
form post whose headers were stripped.

> `SameSite=Lax` cookies already block cross-site `POST` from HTML forms; the `origin` option closes the remaining "sibling subdomain" case. See [Security — Origin Validation](./security.md#origin-validation) for the full rule table.

### Option B: custom middleware

Only needed if you want `Sec-Fetch-Site` enforcement **without** setting an `origin` allowlist (Option A already does both, in one). Check `Sec-Fetch-Site` (Fetch Metadata) or `Origin` yourself before the RPC middleware:

```ts
// Express
app.use((req, res, next) => {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
});
app.use(createRPCMiddleware());
```

Note that strict checks rejecting requests _without_ these headers (TanStack Start style) will break curl and native clients — only enforce when the header is present, or provide an opt-out.

## SSR vs SPA

The plugin resolves server functions differently between the server and client bundles — see [Getting Started — SSR vs SPA](./getting-started.md#ssr-vs-spa) for how both projects look. The same import works in both; on the client it's swapped for a `fetch`-based module at build time.

## File Naming

Only files matching `server.ts`, `server.js`, `server.mjs`, `server.mts` in `src/api/` are scanned (see [Getting Started — Project Structure](./getting-started.md#required-project-structure)). Export functions individually for proper client module mapping:

```ts
// ✅ Good — individual exports
export const sayHi = createServerFunction("say-hi", fn);
export const add = createServerFunction("add-numbers", fn);

// ❌ Avoid — default export or bundled objects
export default { sayHi, add };
```

> End of the guide. Each page in the [Table of Contents](#table-of-contents) below is self-contained — jump in anywhere or revisit the [Quick Start](./quickstart.md) to see everything wired together.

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
