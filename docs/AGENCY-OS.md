# Adex Agency OS — inside Adex HQ (3 Dec 2026)

Adex works as a full media / ad / social-media agency: reels, ad campaigns, lead generation, websites and apps,
sold as **packages** or as **single jobs**. HQ runs the whole flow, with autopilot where possible and Saurabh's (and the
client's) approval where it matters. Reel Studio keeps running on the PC; HQ sends it work.

## 1. The objects

| Object | What | Example |
|---|---|---|
| **Client** | A business Adex works for: website, industry, country / region / city, contacts, brand kit (`assets/brand/adex-<client>/`) | Smile Dental Clinic, Pune |
| **Service** (atomic job, has its own workflow) | One kind of work with a price unit | Website audit · Ad strategy + funnel · Campaign management (per month) · Lead engine setup · Reel (per reel) · Video ad (per ad) · Static creative · Landing page · Website build · App build · SEO / Google Business · Social media management (per month) |
| **Package** | Services + quantities + billing (one-time or monthly / yearly) | "Growth" = strategy + 2 campaigns + 8 reels/month + landing + lead engine + monthly report |
| **Order** | What a client bought: a package, or single services (à la carte), or a custom quote | Smile Dental → Growth package, monthly |
| **Project** | Created from an order; one per deliverable stream; runs the service workflow | "Smile Dental — Teeth whitening campaign Dec" |
| **Task** | One step of a workflow, done by an **engine** or a **person** | "Write ad scripts" (GE) · "Shoot clinic tour" (client/Saurabh) · "Edit reel 3" (Reel Studio on PC) |
| **Deliverable** | Files the client gets + approval state | reel_03_v2.mp4, landing page URL, report.pdf |
| **Invoice** | One-time or recurring (Razorpay later) | ₹ per month, GST |

## 2. Service workflows (templates; each step = engine or person)

| Service | Steps |
|---|---|
| **Website audit** | fetch site → speed / mobile / CTA / tracking / SEO / trust check → findings + fixes → report |
| **Ad strategy + funnel** | Growth Engine stages: brief → market (local competitors) → funnel + media plan (country, region, city radius, audience) |
| **Campaign management** | launch (approval) → daily optimiser → weekly learnings → monthly report |
| **Lead engine** | lead form / click-to-WhatsApp → scoring → WhatsApp auto-reply → CRM → booking (e.g. dental appointment) |
| **Video ad / reel** | brief → script (**approval**) → choose production mode per shot (below) → storyboard (**approval**) → generate / shoot → **edit in Reel Studio (PC)** → review (different model) → client approval → deliver |
| **Landing page** | copy → page → tracking → publish |
| **Website / app build** | requirements → PRD → 2–3 design samples (**approval**) → build in its own repo (Claude Code session) → staging link → client review → launch → maintenance (monthly) |
| **Social media management** | monthly content plan → reels/posts production → schedule → monthly report |

**Video production modes** (chosen per shot, mixed in one video):

| Mode | Tool | When |
|---|---|---|
| AI video | Google Flow / Veo, Gemini images, HeyGen twin (labelled AI) | No shoot possible, product/concept shots |
| Shoot | Shot list + shoot guide sent to client / Saurabh (`docs/SHOOT-GUIDE_*.md`) | Real place, real doctor, testimonials |
| Screen / UI | screen-capture | Apps, software |
| Stock b-roll | Pexels (licence log) | Fillers |

## 3. Example: dental website → campaign

| # | Step | Who | Output |
|---|---|---|---|
| 1 | Intake: URL, goal (appointments), country India, city Pune + 8 km radius, budget, offer (whitening ₹2,999) | You / client form | client + order |
| 2 | Website audit | GE (auto) | "No WhatsApp button, slow on mobile, no pixel" |
| 3 | Brief + market (local dentists, their ads, "dentist near me" keywords) | GE (auto) | brief, competitor table |
| 4 | Funnel: Google Search (high intent) + Meta lead ads in radius; **health ad policy checks** (no before/after promises, no personal-health targeting) | GE (auto) | campaign plan, budget split |
| 5 | Creative plan: 3 reels (doctor talking = shoot, clinic tour = shoot, "how whitening works" = AI) + 4 statics | GE (auto) | scripts + shot modes |
| 6 | Script + storyboard approval | **You + client** | approved script |
| 7 | AI shots generated · shoot guide sent · footage uploaded from phone | Flow (you) / client | raw clips |
| 8 | Edit + captions + packshot | **Reel Studio on PC** | reel v1 → review → v2 |
| 9 | Landing page (or website fix project) | GE / build | page live |
| 10 | Launch | **You (approval + caps)** | campaigns live |
| 11 | Leads → WhatsApp reply → appointment booked → CRM | Lead engine (auto) | appointments |
| 12 | Daily optimise, monthly report to client | GE (auto) | report |

## 4. Reel Studio on the PC: the Studio Worker

Reel Studio stays offline on the PC (GPU, models, footage). A small **Studio Worker** on the PC connects it to HQ:

* Polls HQ over HTTPS (outbound only; no port opened on the PC). When the PC is on, it claims jobs: edit, render,
  proofs. When the PC is off, jobs wait; HQ shows "waiting for PC".
* Job = project folder + approved script/storyboard + clips. Footage uploaded to HQ from the phone is pulled into
  `creator\_inbox\` or the project's `raw\`.
* Runs the existing tools (`adex.py`, `build.py`, `precheck.py`, `proofs.py`, `reel-review`) — or opens a Claude Code
  session for creative edits you want to steer.
* Sends progress (stage, % render) to the HQ feed, uploads preview + final to HQ storage for client approval.
* Respects `REEL_CONCURRENCY` (50 % while you work, 100 % when you say you're away) and HQ "Stop all".

## 5. Packages vs single jobs (proposal, prices to decide)

| Offer | Contains | Billing |
|---|---|---|
| Single jobs (à la carte) | Any service from the catalog at its unit price | One-time |
| **Reels** | 8 / 12 / 20 reels a month (AI / shoot mix), captions, covers | Monthly |
| **Ads + Leads** | Strategy, 2 campaigns, 6 ad creatives / month, landing page, lead engine, monthly report (ad spend paid by client) | Monthly, 3-month minimum |
| **Growth** | Ads + Leads + 8 reels / month + social media management | Monthly / yearly |
| **Launch** | Website audit + landing page + 4 ads + 14-day test | One-time |
| **Build** | Website or app per quote; maintenance add-on | Quote + monthly |
| Custom | Any mix; quote generated from the catalog | Quote |

## 6. Place in HQ and SaaS

* New HQ sections: **Clients · Projects (board) · Services & packages · Production (video queue incl. PC worker) · Invoices**.
* Growth Engine is the strategy / ads / leads engine used *inside* projects; `adex.py` is the video engine.
* SaaS later: the same Agency OS can be sold to other small agencies as its own module (their clients, their
  packages, their workers) — workspace + entitlement rules from `SAAS-ARCHITECTURE.md` apply unchanged.
* Rules kept: script + storyboard approval in Saurabh's own words; client approval before anything public in the
  client's name; no fake numbers / client names on proof; AI presenter labelled; ad spend only inside approved caps.
