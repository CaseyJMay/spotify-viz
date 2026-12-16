// vizjam.app: the download page (site/). The visualizer itself ships inside
// the desktop app (vite.config.ts builds it for that).
import { defineConfig } from "vite";

export default defineConfig({
  root: "site",
  publicDir: "public",
  server: { port: 3001 },
  build: {
    outDir: "../site-build",
    emptyOutDir: true,
  },
});
