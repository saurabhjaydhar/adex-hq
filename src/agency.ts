// SAMPLE DATA — agency side (services, packages, clients, projects). Prices are placeholders to show the layout.

export type Who = "engine" | "you" | "client" | "pc";
export interface Service { id: string; name: string; group: "Strategy" | "Ads & leads" | "Video" | "Build" | "Social" | "Automation & AI"; unit: string; price: number; steps: string[]; engine: string }

export const SERVICES: Service[] = [
  { id: "audit", name: "Website audit", group: "Strategy", unit: "one-time", price: 4999, engine: "Growth Engine", steps: ["Fetch site", "Speed / mobile / CTA / tracking / SEO", "Fix list + report"] },
  { id: "strategy", name: "Ad strategy + funnel", group: "Strategy", unit: "one-time", price: 9999, engine: "Growth Engine", steps: ["Brief", "Market + local competitors", "Funnel + media plan"] },
  { id: "campaign", name: "Meta ads (Facebook + Instagram)", group: "Ads & leads", unit: "per month", price: 14999, engine: "Growth Engine · Meta Ads MCP", steps: ["Launch (approval)", "Daily optimiser", "Weekly learnings", "Monthly report"] },
  { id: "gads", name: "Google Ads (Search / PMax / Shopping)", group: "Ads & leads", unit: "per month", price: 14999, engine: "Growth Engine · Google Ads API", steps: ["Keywords + structure", "Launch (approval)", "Search terms + negatives weekly", "Monthly report"] },
  { id: "wa_ads", name: "WhatsApp marketing (click-to-WhatsApp + broadcasts)", group: "Ads & leads", unit: "per month", price: 9999, engine: "Meta + WhatsApp API", steps: ["CTWA ads", "Bot first reply", "Templates (approval)", "Opt-in broadcasts", "Report"] },
  { id: "yt", name: "YouTube ads", group: "Ads & leads", unit: "per month", price: 9999, engine: "Google Ads", steps: ["Video (Reel Studio)", "Audiences", "Launch (approval)", "Report"] },
  { id: "li", name: "LinkedIn ads (B2B)", group: "Ads & leads", unit: "per month", price: 14999, engine: "LinkedIn Campaign Manager", steps: ["Audiences by title", "Lead gen form", "Launch (approval)", "Report"] },
  { id: "leads", name: "Lead engine setup", group: "Ads & leads", unit: "one-time", price: 7999, engine: "Growth Engine", steps: ["Form / click-to-WhatsApp", "Scoring", "WhatsApp auto-reply", "CRM + booking"] },
  { id: "landing", name: "Landing page", group: "Ads & leads", unit: "one-time", price: 6999, engine: "Growth Engine", steps: ["Copy", "Page", "Tracking", "Publish"] },
  { id: "reel", name: "Reel", group: "Video", unit: "per reel", price: 2499, engine: "Reel Studio (PC)", steps: ["Script (approval)", "Shot modes", "Generate / shoot", "Edit on PC", "Review", "Client OK"] },
  { id: "videoad", name: "Video ad", group: "Video", unit: "per ad", price: 7999, engine: "adex.py + Reel Studio", steps: ["Script (approval)", "Storyboard (approval)", "Flow shots", "Edit on PC", "Review", "Client OK"] },
  { id: "static", name: "Static creative", group: "Video", unit: "per design", price: 799, engine: "design-asset", steps: ["Concept", "Design", "Client OK"] },
  { id: "smm", name: "Social media management", group: "Social", unit: "per month", price: 19999, engine: "Agency OS", steps: ["Monthly plan", "Production", "Schedule", "Report"] },
  { id: "wa_bot", name: "WhatsApp auto-reply / chatbot", group: "Automation & AI", unit: "setup + per month", price: 9999, engine: "Automation recipe", steps: ["Questions + answers", "Bot flow", "Test", "Go live", "Monitor"] },
  { id: "voice", name: "AI voice agent / IVR", group: "Automation & AI", unit: "setup + per month", price: 24999, engine: "Automation recipe", steps: ["Call script (approval)", "Number + IVR", "AI voice (Hindi/Hinglish)", "Test calls", "Go live", "Monitor minutes"] },
  { id: "missed", name: "Missed call → WhatsApp", group: "Automation & AI", unit: "setup + per month", price: 4999, engine: "Automation recipe", steps: ["Number", "WhatsApp template", "Go live"] },
  { id: "booking", name: "Booking + reminders", group: "Automation & AI", unit: "setup + per month", price: 12999, engine: "Automation recipe", steps: ["Calendar", "Booking link", "Reminder WhatsApp / call", "No-show follow-up"] },
  { id: "flow", name: "Workflow automation (n8n)", group: "Automation & AI", unit: "per flow", price: 7999, engine: "n8n", steps: ["Map steps", "Build flow", "Test with client data", "Go live"] },
  { id: "custom", name: "Custom automation / tool", group: "Automation & AI", unit: "quote", price: 0, engine: "Claude Code session / n8n", steps: ["Discovery call", "Requirements", "Solution + running cost", "Quote (approval)", "Build", "Test", "Go live", "Maintenance"] },
  { id: "web", name: "Website build", group: "Build", unit: "quote", price: 0, engine: "Claude Code session", steps: ["Requirements", "PRD", "Design samples (approval)", "Build", "Staging", "Launch"] },
  { id: "app", name: "App build", group: "Build", unit: "quote", price: 0, engine: "Claude Code session", steps: ["Requirements", "PRD", "Design samples (approval)", "Build", "Beta", "Store launch"] },
];

export interface Pack { id: string; name: string; tag: string; billing: string; price: number; items: [string, string][]; popular?: boolean }
export const PACKAGES: Pack[] = [
  { id: "launch", name: "Launch", tag: "Test ads in 14 days", billing: "one-time", price: 24999, items: [["audit", "1"], ["landing", "1"], ["static", "4"], ["campaign", "14 days"]] },
  { id: "reels", name: "Reels", tag: "Show up every week", billing: "per month", price: 17999, items: [["reel", "8"], ["static", "4"]] },
  { id: "adsleads", name: "Ads + Leads", tag: "Ads that bring calls", billing: "per month · 3-month min", price: 34999, popular: true, items: [["strategy", "1"], ["campaign", "2 campaigns"], ["videoad", "2"], ["static", "6"], ["landing", "1"], ["leads", "1"]] },
  { id: "automate", name: "Automate", tag: "Never miss a customer", billing: "setup ₹14,999 + per month", price: 9999, items: [["wa_bot", "1"], ["missed", "1"], ["booking", "1"], ["voice", "add-on"]] },
  { id: "growth", name: "Growth", tag: "Ads + content + leads", billing: "per month / yearly −2 months", price: 59999, items: [["strategy", "1"], ["campaign", "2 campaigns"], ["reel", "8"], ["videoad", "2"], ["smm", "1"], ["leads", "1"]] },
];

export interface Step { name: string; who: Who; state: "done" | "now" | "wait" | "todo"; note?: string }
export interface Project { id: string; client: string; title: string; service: string; city: string; due: string; steps: Step[]; owner: "auto" | "you" | "client" | "pc" }

export const CLIENTS = [
  { id: "smile", name: "Smile Dental Clinic", industry: "Dental clinic", site: "smiledental.example", where: "Pune · 8 km radius", pack: "Ads + Leads", mrr: 34999, status: "active" },
  { id: "st", name: "ServiceTotal", industry: "Home services", site: "servicetotal.example", where: "Mumbai", pack: "Video ad × 2 (single jobs)", mrr: 0, status: "active" },
  { id: "fit", name: "FitBox Gym", industry: "Gym", site: "fitbox.example", where: "Bangalore · HSR", pack: "Reels", mrr: 17999, status: "onboarding" },
  { id: "kh", name: "Kirana Hub app", industry: "Grocery app", site: "—", where: "India", pack: "App build (quote)", mrr: 0, status: "proposal" },
];

export const PROJECTS: Project[] = [
  {
    id: "p-smile-1", client: "Smile Dental Clinic", title: "Teeth whitening campaign · Dec", service: "Ads + Leads", city: "Pune", due: "12 Dec", owner: "you",
    steps: [
      { name: "Intake", who: "you", state: "done", note: "Goal: appointments · offer whitening ₹2,999" },
      { name: "Website audit", who: "engine", state: "done", note: "No WhatsApp button · 6.1 s mobile load · no pixel" },
      { name: "Brief + local market", who: "engine", state: "done", note: "14 dentists in radius · 3 run ads" },
      { name: "Funnel + media plan", who: "engine", state: "done", note: "Google Search + Meta lead ads · health-ad policy checked" },
      { name: "Scripts (3 reels, 4 statics)", who: "you", state: "now", note: "Waiting for your approval" },
      { name: "Shoot / AI generate", who: "client", state: "todo", note: "Doctor talk = shoot · clinic tour = shoot · 'how it works' = AI" },
      { name: "Edit in Reel Studio", who: "pc", state: "todo" },
      { name: "Review + client OK", who: "client", state: "todo" },
      { name: "Landing page", who: "engine", state: "todo" },
      { name: "Launch (caps)", who: "you", state: "todo" },
      { name: "Leads → bookings", who: "engine", state: "todo" },
    ],
  },
  {
    id: "p-st-1", client: "ServiceTotal", title: "Diwali offer video ad", service: "Video ad", city: "Mumbai", due: "Fri", owner: "you",
    steps: [{ name: "Script", who: "you", state: "done" }, { name: "Storyboard", who: "you", state: "now", note: "12 shots" }, { name: "Flow shots", who: "you", state: "todo" }, { name: "Edit on PC", who: "pc", state: "todo" }, { name: "Client OK", who: "client", state: "todo" }],
  },
  {
    id: "p-fit-1", client: "FitBox Gym", title: "December reels (8)", service: "Reels", city: "Bangalore", due: "31 Dec", owner: "pc",
    steps: [{ name: "Content plan", who: "engine", state: "done" }, { name: "Scripts", who: "you", state: "done" }, { name: "Shoot", who: "client", state: "done", note: "Footage uploaded 2 Dec" }, { name: "Edit reels 1–3", who: "pc", state: "now", note: "Reel 2 rendering 64 %" }, { name: "Client OK", who: "client", state: "todo" }],
  },
  {
    id: "p-kh-1", client: "Kirana Hub app", title: "Grocery ordering app", service: "App build", city: "India", due: "quote", owner: "auto",
    steps: [{ name: "Requirements", who: "client", state: "done" }, { name: "PRD", who: "engine", state: "now", note: "Drafting" }, { name: "Design samples", who: "you", state: "todo" }, { name: "Quote", who: "you", state: "todo" }],
  },
];

export const WORKER = { online: true, host: "Saurabh PC", concurrency: "50 %", queue: [
  { job: "FitBox reel 2 · final render", pct: 64 },
  { job: "FitBox reel 3 · proofs", pct: 0 },
  { job: "ServiceTotal · rough cut", pct: 0 },
] };

export const inr = (n: number) => (n ? `₹${n.toLocaleString("en-IN")}` : "Quote");
