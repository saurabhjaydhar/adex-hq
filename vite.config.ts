import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// PWA plugin is added when the app is deployed to the VPS.
// Dev: every /api call goes to HQ core (python server/hq.py serve --dev, port 8790), which checks the workspace
// and forwards /api/ge/* to Growth Engine (python growth-engine/ge.py serve, port 8787).
export default defineConfig({
  plugins: [react()],
  // changeOrigin false keeps Host = the page's host, so HQ core's same-origin check on POSTs passes.
  server: { proxy: { "/api": { target: "http://127.0.0.1:8790", changeOrigin: false } } },
});
