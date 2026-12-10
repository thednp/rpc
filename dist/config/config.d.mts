/**
 * Vite-free configuration helpers.
 *
 * This module intentionally has zero runtime dependencies (not even on `vite`),
 * so `rpc.config.ts` files that import it stay safe to load in serverless
 * bundles where Vite is not installed. Importing the main plugin entry
 * (`@thednp/rpc`) instead would drag Vite into every server-side consumer.
 */
import "vite";
import "@thednp/rpc";
import "express";
import "hono";
import "@hono/node-server";
import "hono/utils/http-status";
import "hono/factory";
import "fastify";
import "fastify-plugin";
import "koa";
import "h3";
/**
 * ### @thednp/rpc
 * The plugin configuration allows for granular control of your
 * application RPC calls. The default settings are optimized for development
 * environments while providing a secure foundation for production use.
 */
interface RpcPluginOptions {
  // RPC Middleware Options
  /**
   * RPC prefix without leading slash (e.g. "__rpc")
   * Leading slash will be added automatically by the middleware.
   * This prefix defines the base path for all RPC endpoints.
   * @default "__rpc"
   * @example
   * // Results in endpoints like: /api/rpc/myFunction
   * rpcPrefix: "api/rpc"
   */
  rpcPrefix: string;
  /**
   * Root directory from which the plugin scans for server files.
   * Defaults to `<root>/src/api`. Use this in monorepos where server files
   * live in a shared package outside the current project root.
   * @default undefined (resolves to src/api relative to the Vite root)
   */
  scanRoot?: string;
  /**
   * Server file matching mode. Use `"exact"` (default) for the classic
   * `server.ts|js|mjs|mts` names, or `"glob"` to match `**\/*.server.{ts,js,mjs,mts}`
   * inside the scan root.
   * @default "exact"
   */
  serverFiles?: "exact" | "glob";
  /**
   * Suppress the "no RPC config found" warning when no config file is
   * discovered. Useful when the plugin is wrapped by another tool that
   * provides configuration externally (e.g. a meta-framework adapter).
   * @default false
   */
  silent?: boolean;
}
/**
 * Type-safe helper to create an RPC configuration object.
 * Merges the provided partial config over the built-in defaults,
 * skipping explicitly `undefined` values.
 * @param uniConfig - System-wide RPC configuration overrides
 * @returns Complete RPC plugin options with defaults applied
 */
export declare const defineConfig: (c: Partial<RpcPluginOptions>) => RpcPluginOptions;
export {};
//# sourceMappingURL=config.d.mts.map