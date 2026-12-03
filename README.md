# Adex HQ

One place to watch and run everything (Growth Engine, Creator Pulse admin, Adex ads, Reel Studio, TraderMindX monitor).
Autopilot by default; Saurabh watches and interrupts. SaaS-ready: workspaces + module entitlements + plans (selling off for now).

* Structure: `docs/SAAS-ARCHITECTURE.md` · sample screens: `docs/samples/`
* Dev: `npm install` then `npm run dev` → http://localhost:5180 (proxies `/api/ge` to `python growth-engine/ge.py serve`)
* Stack: React + Vite + TypeScript, react-router, TanStack Query, Recharts (PWA plugin at deploy)

Status: **sample screens (mock data)**, waiting for approval. Clip Machine is deliberately NOT part of HQ (decided 3 Dec 2026).
