import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    open: true,
    // Dev only: forward API calls to the Python backend. In production the
    // backend serves this build directly, so requests are same-origin.
    proxy: {
      "/api": "http://localhost:5000",
    },
  },
  build: {
    outDir: 'build',
    // TVs run older browsers (LG webOS 6 is Chromium 79), and the desktop app
    // serves the same build to them for "Watch on another screen".
    target: ['es2019', 'chrome79', 'safari14'],
    rollupOptions: {
      input: {
        main: 'index.html',
        screen: 'screen.html',
      },
    },
  },
});
