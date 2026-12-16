import { defineConfig } from "vite";

// The Car Thing runs Chrome 69: transpile modern syntax down to it.
export default defineConfig({
  base: "./",
  build: { target: "chrome69", cssTarget: "chrome69", assetsInlineLimit: 0 },
  esbuild: { target: "chrome69" },
});
