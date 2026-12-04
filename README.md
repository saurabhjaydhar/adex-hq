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
| 2b | Engine steps run by themselves (drafts by headless `claude -p` on the VPS, strategy / ads / landing via the Growth Engine; account steps stay by hand until M5); approvals need your own words; headless reel-edit session on the PC up to a draft (offered when “Edit on PC” starts) → proofs → your approval → final render | **done (4 Dec 2026)** |
| 3 | Creator Pulse admin + TraderMindX monitor | |
| 4 | VPS deploy (HTTPS, login), PWA + phone alerts | **done (3 Dec 2026)** — https://hq.189-72-147-188.sslip.io |
| 5 | Ad accounts connected (Meta / Google, paused + caps), live results | |
| 6 | Selling: plans, Razorpay, customer app face, Claude API key + metering | |

## Engine steps (M2b)
| Step kind (catalog.json, 3rd field) | What happens when the step starts |
|---|---|
| `draft` / `draft:opus` | HQ (VPS) runs `claude -p` (sonnet / opus, adexhq's own Claude login) with `server/prompts/engine.md`, the client card, earlier steps' drafts and the GE playbooks; tools: read + web search/fetch only. The draft is saved, the step is marked done, the next step starts (an approval → Telegram "Draft ready"). |
| `ge:<stage>` | HQ creates / reuses the client's Growth Engine product and runs the missing stages up to `<stage>`. |
| `manual` | Needs connected ad / WhatsApp / phone accounts (M5): shows in Needs you, done by hand. |

* Modes (Autopilot → Adex): **manual** = you tap “Run the engine”; **assist / autopilot** = starts by itself, once per step.
  Failures and your own Stop are never retried by themselves (Retry button). Stop all / Adex paused holds running steps
  (killed, back in the queue) — they restart on resume. An HQ restart re-queues a cut run.
* Redo: open a draft → “Redo with a note”. Approval steps (name contains “approval”) need 2+ words of your own.
* Env: `HQ_CLAUDE_CMD` (JSON list, tests), `HQ_GE_DIR` (playbooks), `HQ_ENGINE_TIMEOUT` (s, default 1800), `HQ_ENGINE_PAR` (default 2).
* Headless edit (`edit_session`, PC Studio Worker): fixed prompt in `worker/worker.py`, `claude -p --permission-mode acceptEdits`
  with only file tools, Reel Studio skills and `python` / `ffmpeg` / `ffprobe`; stops at a draft render; never final render,
  posting or paid generation; assumptions → `review/hq_session_notes.md`; full trace `review/hq_session_<job>.jsonl`.
  Offered as a Needs-you action when “Edit on PC” starts on a linked project (autopilot: runs after the cancel window), or
  “✦ Edit with Claude” in the project's Reel Studio card. When it finishes, the Edit step is done → proofs → your approval →
  final render → review pack.

