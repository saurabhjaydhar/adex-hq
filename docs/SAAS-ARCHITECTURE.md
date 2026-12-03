# Adex HQ — SaaS-ready structure (3 Dec 2026)

Now: only Saurabh uses it (one workspace, everything unlocked, billing off).
Later: sell modules separately as monthly / yearly memberships. Build it so that switch is a setting, not a rewrite.

## 1. Core ideas

| Idea | Now | Later (selling) |
|---|---|---|
| **Workspace** (= one customer account) | 1 workspace: `adex` (owner) | One per customer; every row, file, job and secret belongs to one workspace |
| **Module** | GE, Adex ads, Creator Pulse, Reel Studio (+ owner-only monitors) | Each module sold on its own, or in a bundle |
| **Entitlement** (which workspace may use which module, on which plan) | `adex` → all modules, plan `internal` | Set by billing: active / trial / past_due / cancelled, renews_at |
| **Plan** | `internal` | Per module: Starter / Pro × monthly / yearly (yearly ≈ 2 months free); limits per plan |
| **Usage meter** | Logs Claude calls, renders, ad accounts per run | Plan limits + fair-use; cost per workspace visible to owner |
| **Billing** | Off (`SELLING_ENABLED=false`) | Razorpay subscriptions (India, UPI autopay) → webhooks update entitlements |
| **Roles** | owner | owner · admin · member per workspace; Saurabh = platform admin |

## 2. Two faces, one React codebase

| Face | Who | Shows |
|---|---|---|
| **Owner HQ** (`hq.…`) | Saurabh | Everything: control tower, autopilot, all modules, all workspaces, revenue, costs, owner-only monitors |
| **Customer app** (`app.…`, white-label later) | Paying members | Only the modules their workspace is entitled to; own feed, own autopilot, own billing page |

Same components; the menu and routes come from the workspace's entitlements.

## 3. Module contract (every module, old or new)

Each module ships a `module.json` and a backend that obeys these rules:

```json
{ "id": "ge", "name": "Growth Engine", "sellable": true, "owner_only": false,
  "api": "/api/ge", "routes": ["/ge"], "plans": ["starter", "pro"],
  "limits": { "starter": { "products": 2, "runs_per_month": 10 }, "pro": { "products": 10, "runs_per_month": 60 } },
  "events": ["stage.done", "ad.paused", "lead.new", "approval.needed"] }
```

* Every API call carries the workspace (signed token from HQ core); the backend checks the entitlement first.
* Data is stored per workspace (`workspace_id` column, or `data/<workspace>/` folders for file-based modules).
* Customer secrets (Meta / Google / WhatsApp tokens) stored encrypted per workspace, never shared.
* Every action → one event to the HQ feed (same shape for all modules) → live feed, alerts, audit.
* Money / public actions go through the shared approval + cancel-window service, never module-local shortcuts.

## 4. HQ core (small service, the only shared backend)

auth + workspaces + roles · entitlements + plans · billing webhooks (later) · events feed + alerts (push, Telegram) ·
approvals + cancel window + Stop all · usage meter · audit log · encrypted secrets vault.
Modules stay in their own repos and processes; HQ core never holds module business logic.

## 5. Which module is sellable

| Module | Sell later? | Why |
|---|---|---|
| Growth Engine | **Yes**, main SaaS | Every small business needs ads → leads; works for any product |
| Creator Pulse | **Yes** (already a SaaS) | Its customer app stays separate (FastAPI + HTMX); HQ holds the owner/admin side |
| Adex ads | As a **service** (done-for-you), not self-serve | Needs your approvals and Flow clips by hand |
| Reel Studio | Maybe much later | Runs on the PC GPU; needs cloud rendering first |
| Clip Machine | **No, not in HQ at all** (see §6) | |
| TraderMindX | **No, owner-only monitor** | Selling finance signals needs SEBI registration; stays a personal sandbox |

## 6. Clip Machine: inside or separate?

**Decided 3 Dec 2026 (Saurabh): Clip Machine stays fully separate, not in HQ, not even as a monitor.**
It keeps its own VPS process and its own PWA dashboard. HQ's "Stop all" does not touch it.

| Reason | Detail |
|---|---|
| It is your income engine, not a product | It earns from clipping campaigns with your channels; selling it to other clippers puts them in the same campaigns, competing for the same payout pool |
| Platform risk | Automated posting to YouTube/other platforms; if a customer's channel gets banned, that's a support and reputation problem for Adex |
| Heavy cost per user | Video download, cut, render, storage per customer = high compute; margins thin at membership prices |
| It already works | 24×7 on the VPS with its own PWA; merging adds risk with no gain |
| Door stays open | Because of the module contract, it can become a sellable "for clippers" module later, a separate decision |

## 7. Claude cost when selling

Today the engines call `claude -p` on Saurabh's own Claude subscription. Before any customer uses them, they must
move to a **Claude API key (pay per use)**, check the Anthropic terms for commercial use, and meter tokens per
workspace so each plan's price covers its usage.

## 8. Order of work

1. Samples approved → HQ shell (React) with workspace + entitlement checks built in from day 1 (one workspace).
2. HQ core: auth, workspaces, entitlements, events feed, approvals/cancel window.
3. Modules on the contract: GE → Creator Pulse admin → TraderMindX monitor → Adex → Reel Studio.
4. Deploy on the VPS. Use it yourself until stable.
5. Selling: plans + prices, Razorpay, customer app face, API key + metering, terms/privacy pages. Turn on
   `SELLING_ENABLED` per module.
