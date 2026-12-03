import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// Dev: every /api call goes to HQ core (python server/hq.py serve --dev, port 8790), which checks the workspace
// and forwards /api/ge/* to Growth Engine. changeOrigin false keeps Host = the page's host (same-origin check).
// PWA: installable on the phone; only the app shell is cached — /api is never cached (always live data).
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["apple-touch-icon.png"],
      manifest: {
        name: "Adex HQ",
        short_name: "Adex HQ",
        description: "Watch and run everything: Growth Engine, agency projects, autopilot.",
        start_url: "/",
        display: "standalone",
        background_color: "#0b0b0d",
        theme_color: "#0b0b0d",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: { navigateFallbackDenylist: [/^\/api/], runtimeCaching: [] },
    }),
  ],
  server: { proxy: { "/api": { target: "http://127.0.0.1:8790", changeOrigin: false } } },
});
