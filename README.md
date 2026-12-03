# Adex HQ

One place to watch and run everything: Growth Engine, Agency (clients, packages, projects), Creator Pulse, Reel Studio,
TraderMindX (owner-only). Autopilot with a cancel window and Stop all; you watch and step in.
SaaS-ready: workspaces + module entitlements + plans (selling off for now). Clip Machine is deliberately NOT part of HQ.

## Run on the PC (3 processes)
```bash
python growth-engine/ge.py serve                 # Growth Engine API, port 8787
python adex-hq/server/hq.py serve --dev          # HQ core, port 8790 (--dev = no login, 127.0.0.1 only)
npm --prefix adex-hq run dev                     # UI, http://localhost:5180
```
Without `--dev`: create your login once with `python adex-hq/server/hq.py set-password --email you@…` (you type the
password; it is stored hashed in `data/hq.sqlite`). Production UI: `npm --prefix adex-hq run build`, then HQ core serves
`dist/` itself on port 8790.

Tests: `cd adex-hq && python -m unittest server/test_hq.py` (temp DB: auth, orders → projects, cancel window,
Stop all, workspace isolation, entitlements).

## Studio Worker (PC)
Start: double-click `adex-hq\worker\start_worker.bat` (50 % CPU; `set REEL_CONCURRENCY=100%` first when you are away).
One-time token: `python adex-hq/deploy/deploy.py worker-setup`. Check: `python adex-hq/worker/worker.py --check`.
Runs only 5 fixed job kinds on projects inside C:\content-creation; HQ Stop all / Reel Studio pause stops it.

## Layout
* `server/hq.py` — HQ core (stdlib http.server + sqlite3, no packages): auth, workspaces, entitlements, events feed,
  actions + cancel window + Stop all, agency (clients, catalog, orders → projects → steps), Growth Engine proxy.
* `server/catalog.json` — seed services (with workflow steps + owner: auto / you / client / PC) and packages.
* `src/` — React app (Vite + TS, react-router, TanStack Query). `docs/` — SaaS + Agency OS design, sample screenshots.
* `data/` — local database (gitignored).

## Milestones
| M | What | Status |
|---|---|---|
| 1 | Core + agency + Growth Engine in HQ, real data | **done (3 Dec 2026)** |
| 2a | Studio Worker: PC pulls fixed Reel Studio jobs (precheck, proofs, draft/final render → versions/vN, review pack) from the VPS HQ; Edit-done → proofs → your approval → final render → review pack | **done (3 Dec 2026)** |
| 2b | Engine steps run by themselves; headless reel-edit sessions | next |
| 3 | Creator Pulse admin + TraderMindX monitor | |
| 4 | VPS deploy (HTTPS, login), PWA + phone alerts | **done (3 Dec 2026)** — https://hq.189-72-147-188.sslip.io |
| 5 | Ad accounts connected (Meta / Google, paused + caps), live results | |
| 6 | Selling: plans, Razorpay, customer app face, Claude API key + metering | |
