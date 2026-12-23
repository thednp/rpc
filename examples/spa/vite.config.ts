import { defineConfig, Plugin } from "vite";
import { default as rpc, loadRPCConfig } from "@thednp/rpc";

export default defineConfig(async (config) => {
  const rpcConfig = await loadRPCConfig();
  const proxyPort = 3000;

  if (config.isPreview) {
    const { startProxyServer } = await import("./server.ts");
    await startProxyServer(proxyPort);
  }

  return {
    plugins: [rpc() as any],
    preview: {
      port: 5173,
      proxy: {
        [`/${rpcConfig.rpcPrefix}`]: {
          target: `http://localhost:${proxyPort}`,
          // Keep the original Host (localhost:5173): the RPC origin check
          // defaults to "self" and compares Origin against Host — rewriting
          // Host to the backend port (:3000) made every preview call 403.
          changeOrigin: false,
          secure: false,
        },
      },
    },
  };
});
