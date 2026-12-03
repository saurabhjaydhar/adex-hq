// SAMPLE DATA for the preview screens. Growth Engine / Creator Pulse numbers come from the real
// Creator Pulse run (3 Dec 2026); spend, leads and the feed are made up to show the layout.

export type Mode = "manual" | "assist" | "autopilot";
export type ModuleId = "ge" | "adex" | "cp" | "tmx" | "rs";

export interface Mod {
  id: ModuleId;
  name: string;
  short: string;
  color: string;
  where: "VPS" | "PC";
  mode: Mode;
  paused: boolean;
  health: "ok" | "warn" | "bad";
  status: string;
  kpi: { label: string; value: string }[];
  spark: number[];
  auto: string[];
  ask: string[];
  caps?: { daily: number; lifetime: number; spentToday: number; spentTotal: number };
}

export const MODULES: Mod[] = [
  {
    id: "ge", name: "Growth Engine", short: "GE", color: "#d7f25c", where: "VPS", mode: "autopilot", paused: false, health: "ok",
    status: "Creator Pulse: 3 campaigns live, optimiser ran 09:00",
    kpi: [{ label: "Leads today", value: "9" }, { label: "CPL", value: "₹131" }, { label: "Spend", value: "₹1,180" }],
    spark: [4, 6, 5, 8, 7, 9, 11, 9, 12, 10, 14, 9],
    auto: ["Analyse new products (6 stages)", "Second model reviews ads before use", "Pause ads at 2× target CPL", "Shift budget between ad sets (inside cap)"],
    ask: ["First launch of a campaign", "Raising the daily / lifetime cap", "New ad account or payment method"],
    caps: { daily: 1500, lifetime: 25000, spentToday: 1180, spentTotal: 9640 },
  },
  {
    id: "adex", name: "Adex ads", short: "AD", color: "#ff9f6b", where: "PC", mode: "assist", paused: false, health: "warn",
    status: "ServiceTotal ad: storyboard waiting for your words",
    kpi: [{ label: "Projects", value: "2" }, { label: "Waiting on you", value: "1" }, { label: "Due", value: "Fri" }],
    spark: [1, 1, 2, 2, 2, 3, 2, 2, 3, 2, 2, 2],
    auto: ["Brief → script draft", "Storyboard + Flow shot list", "Edit, captions, packshot after approval"],
    ask: ["Script approval (your own words)", "Storyboard approval (your own words)", "Generating Flow clips (you do it)"],
  },
  {
    id: "cp", name: "Creator Pulse", short: "CP", color: "#7aa7ff", where: "VPS", mode: "autopilot", paused: false, health: "ok",
    status: "4 clients synced 08:30 · 1 strike alert sent",
    kpi: [{ label: "Clients", value: "4" }, { label: "Open cases", value: "2" }, { label: "MRR", value: "₹5,996" }],
    spark: [1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4],
    auto: ["Account sync + strike / removal alerts", "Weekly coach report draft", "Case reminders"],
    ask: ["Anything sent in a client's name (client's OK)", "Coach report for done-for-you clients"],
  },
  {
    id: "tmx", name: "TraderMindX", short: "TX", color: "#4ade80", where: "VPS", mode: "autopilot", paused: false, health: "ok",
    status: "14 filings → 3 alerts · sandbox P&L −0.4 %",
    kpi: [{ label: "Alerts today", value: "3" }, { label: "Sandbox P&L", value: "−0.4%" }, { label: "Filings", value: "14" }],
    spark: [3, 5, 2, 6, 4, 3, 5, 7, 4, 3, 6, 3],
    auto: ["NSE/BSE filings → Telegram alerts", "Dummy-money sandbox tracker"],
    ask: ["Never: real orders or stock picks"],
  },
  {
    id: "rs", name: "Reel Studio", short: "RS", color: "#f5b942", where: "PC", mode: "manual", paused: false, health: "ok",
    status: "ezMindAI reel v2 rendering 64 % (PC)",
    kpi: [{ label: "In edit", value: "3" }, { label: "Rendering", value: "1" }, { label: "Ready", value: "2" }],
    spark: [1, 2, 1, 3, 2, 2, 3, 2, 3, 3, 2, 3],
    auto: ["Render, proofs, review pack"],
    ask: ["Every creative decision (you edit with Claude)"],
  },
];

export interface Pending { id: string; mod: ModuleId; title: string; detail: string; runsInSec: number; money?: boolean }
export const PENDING: Pending[] = [
  { id: "p3", mod: "cp", title: "Send weekly coach report to 3 self-serve clients", detail: "Reports passed second-model review · done-for-you clients still wait for you", runsInSec: 95 },
  { id: "p1", mod: "ge", title: "Raise ad set budget ₹400 → ₹480/day", detail: "cp_meta_tofu · angle A2 'Alert within the hour' · CPL ₹96 for 3 days (target ₹150)", runsInSec: 761, money: true },
  { id: "p2", mod: "ge", title: "Pause ad A1-3 (static)", detail: "CPL ₹322 after ₹644 spend = 2.1× target", runsInSec: 402, money: true },
];

export interface Need { id: string; mod: ModuleId; title: string; detail: string; cta: string }
export const NEEDS: Need[] = [
  { id: "n1", mod: "adex", title: "Approve ServiceTotal storyboard", detail: "12 shots · 30 s · approval in your own words", cta: "Review" },
  { id: "n2", mod: "ge", title: "Reel Studio course: 3 open questions", detail: "Price? Launch date? Hinglish or English?", cta: "Answer" },
];

export interface Ev { t: string; mod: ModuleId; kind: "done" | "auto" | "alert" | "blocked"; text: string; sub?: string }
export const FEED: Ev[] = [
  { t: "11:30", mod: "ge", kind: "auto", text: "Paused ad A4-2 (2.3× target CPL)", sub: "Creator Pulse · saved ~₹210/day" },
  { t: "11:12", mod: "tmx", kind: "alert", text: "Alert: HDFC Bank board meeting filing", sub: "Telegram sent · sandbox only" },
  { t: "10:55", mod: "cp", kind: "alert", text: "Strike alert → @stockistakash", sub: "copyright claim on reel 12 Nov · case opened" },
  { t: "10:20", mod: "ge", kind: "done", text: "New lead: Priya · 84k followers · finance", sub: "score hot · WhatsApp reply in 40 s · call booked 4 pm" },
  { t: "09:58", mod: "rs", kind: "done", text: "ezMindAI 'AI twin' reel: proofs ready", sub: "review\\proofs\\sheet.jpg" },
  { t: "09:00", mod: "ge", kind: "auto", text: "Daily optimiser ran", sub: "3 proposals · 1 auto-applied, 2 in cancel window" },
  { t: "08:41", mod: "adex", kind: "blocked", text: "Storyboard ready, waiting for you", sub: "ServiceTotal · 12 shots" },
];

export const GE_PRODUCTS = [
  { slug: "creator-pulse", name: "Creator Pulse", stages: ["done", "done", "done", "done", "done", "done"], live: true },
  { slug: "reel-course", name: "Reel Studio course", stages: ["done", "running", "todo", "todo", "todo", "todo"], live: false },
  { slug: "adex-services", name: "Adex services", stages: ["todo", "todo", "todo", "todo", "todo", "todo"], live: false },
];

export const GE_DAYS = Array.from({ length: 14 }, (_, i) => {
  const spend = [820, 1050, 1180, 1200, 1150, 1210, 1190, 1240, 1180, 1300, 1260, 1320, 1290, 1180][i];
  const leads = [3, 5, 6, 7, 6, 9, 8, 10, 9, 11, 10, 12, 11, 9][i];
  return { day: `D${i + 1}`, spend, leads, cpl: Math.round(spend / leads) };
});

export const GE_ADS = [
  { id: "A2-1", angle: "Alert within the hour", hook: "Post hata, alert usi ghante aaya.", headline: "Ban se pehle pata chale", leads: 41, cpl: 96, state: "scaling" },
  { id: "A1-1", angle: "Fake claim / extortion", hook: "Strike lagaya, phir paise maange.", headline: "Fake claim? Pehle evidence, phir appeal", leads: 28, cpl: 118, state: "live" },
  { id: "A3-2", angle: "No password, no fake promises", hook: "Password nahi chahiye. Kabhi nahi.", headline: "Safe check, zero access risk", leads: 17, cpl: 149, state: "live" },
  { id: "A1-3", angle: "Fake claim / extortion", hook: "Strike hatane ke paise? Mat do.", headline: "Fake claim scam se bacho", leads: 2, cpl: 322, state: "pausing" },
];
