import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// PWA plugin is added when the app is deployed to the VPS (step 5).
// /api/ge → Growth Engine (python ge.py serve) while developing on the PC.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api/ge": { target: "http://127.0.0.1:8787", rewrite: (p) => p.replace(/^\/api\/ge/, "/api") } } },
});
