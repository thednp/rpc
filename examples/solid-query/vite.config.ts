import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import rpc from "@thednp/rpc";

export default defineConfig({
  plugins: [solid({ ssr: true }), rpc()],
});
