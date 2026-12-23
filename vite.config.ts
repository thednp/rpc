import { readFile, writeFile } from "node:fs/promises";
import { defineConfig } from "vite-plus";
import type { Rolldown, UserConfig } from "vite-plus/pack";
import pkg from "./package.json" with { type: "JSON" };

const stripCoverageComments: Rolldown.Plugin = {
  name: "strip-coverage-comments",
  renderChunk(code) {
    const stripped = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => {
      if (!/(?:istanbul|c8)\s+ignore|__coverage__|\bcov_[a-z0-9_]+\b/i.test(comment)) {
        return comment;
      }
      return comment.replace(/[^\r\n]/g, " ");
    });

    return {
      code: stripped,
      map: null,
    };
  },
};

// keep every private adapter submodule manifest on the core package version
const adapterNames = ["express", "fastify", "h3", "hono", "koa"] as const;
await Promise.all(
  adapterNames.map(async (name) => {
    const manifestPath = new URL(`src/${name}/package.json`, import.meta.url).pathname;
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { version?: string };
    if (manifest.version !== pkg.version) {
      manifest.version = pkg.version;
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
  }),
);

// `vp pack` config (was tsdown.config.ts). `exports.packageJson` is
// deliberately absent: the `exports` map in package.json is maintained by
// hand, and a build that rewrites the published manifest is a hazard —
// `scripts/release.js` publishes through npm directly, bypassing any
// catalog/protocol rewriting a package-manager publish would do.
const sharedCfg: UserConfig = {
  target: "esnext",
  format: ["esm"],
  deps: {
    neverBundle: [
      "node",
      "vite",
      "hono",
      "h3",
      "@hono/node-server",
      "koa",
      "fastify",
      "fastify-plugin",
      "express",
      "picocolors",
      "@thednp/rpc",
      "@thednp/rpc/express",
      "@thednp/rpc/server",
      "@thednp/rpc/flash",
    ],
    onlyBundle: false,
  },
  plugins: [stripCoverageComments],
  dts: {
    sourcemap: true,
    sideEffects: false,
  },
};

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    // Markdown is excluded, matching the old `deno fmt` scope
    // (src/tests/examples) — docs are hand-maintained, not formatter-owned.
    ignorePatterns: [
      "dist/**",
      "coverage/**",
      "demo/**",
      "experiments/**",
      "**/dist/**",
      "**/*.md",
    ],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    ignorePatterns: [
      "dist/**",
      "coverage/**",
      "demo/**",
      "scripts/**",
      "tests/**",
      // Examples keep upstream `vite` imports (they are plain Vite apps for
      // users to copy) and are type-checked by their own tsconfigs, as under
      // the old `deno lint src` scope. Formatting still covers them above.
      "examples/**",
      "**/dist/**",
      "**/node_modules/**",
    ],
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        // Empty files under scan fixtures are deliberate scan targets.
        files: ["tests/fixtures/**"],
        rules: { "unicorn/no-empty-file": "off" },
      },
    ],
  },
  resolve: {
    alias: {
      // applied in tests (was vitest.config.ts)
      "@thednp/rpc/express": new URL("src/express/index.ts", import.meta.url).pathname,
      "@thednp/rpc/server": new URL("src/server.ts", import.meta.url).pathname,
      "@thednp/rpc": new URL("src/index.ts", import.meta.url).pathname,
    },
  },
  test: {
    globals: true,
    include: ["tests/**.test.ts"],
    coverage: {
      provider: "istanbul",
      reporter: ["html", "text", "lcov"],
      enabled: true,
      include: ["src/**/*.ts"],
    },
  },
  pack: [
    {
      ...sharedCfg,
      clean: true,
      entry: {
        server: "src/server.ts",
      },
      outDir: "dist/server",
    },
    {
      ...sharedCfg,
      entry: {
        express: "src/express/index.ts",
      },
      outDir: "dist/express",
    },
    {
      ...sharedCfg,
      entry: {
        fastify: "src/fastify/index.ts",
      },
      outDir: "dist/fastify",
    },
    {
      ...sharedCfg,
      entry: {
        "fastify/plugin": "src/fastify/plugin.ts",
      },
      outDir: "dist/fastify/plugin",
    },
    {
      ...sharedCfg,
      entry: {
        hono: "src/hono/index.ts",
      },
      outDir: "dist/hono",
    },
    {
      ...sharedCfg,
      entry: {
        koa: "src/koa/index.ts",
      },
      outDir: "dist/koa",
    },
    {
      ...sharedCfg,
      entry: {
        h3: "src/h3/index.ts",
      },
      outDir: "dist/h3",
    },
    // client helpers
    {
      ...sharedCfg,
      entry: {
        helpers: "src/client-helpers.ts",
      },
      outDir: "dist/helpers",
    },
    // the flash codec — client-safe, unlike `server`, so a page can rehydrate a
    // flash in the browser as well as render it on the server
    {
      ...sharedCfg,
      entry: {
        flash: "src/form-flash.ts",
      },
      outDir: "dist/flash",
    },
    // vite-free config helpers
    {
      ...sharedCfg,
      entry: {
        config: "src/config.ts",
      },
      outDir: "dist/config",
    },
    // vite plugin last
    {
      ...sharedCfg,
      entry: {
        index: "src/index.ts",
      },
      outDir: "dist",
    },
  ],
});
