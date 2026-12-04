// Adex HQ API client — every call goes to HQ core (/api/*), which checks login, workspace and module entitlement.

export class ApiError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch("/api" + path, body === undefined ? { credentials: "same-origin" } : {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || j.msg || `HTTP ${r.status}`);
  return j as T;
}

export type Mode = "manual" | "assist" | "autopilot";
export interface Module { id: string; name: string; color: string; sellable: number; owner_only: number; loc: string; plan: string; status: string }
export interface Me { user: { id: number; email: string; name: string }; role: string; workspace: { id: string; name: string; plan: string }; modules: Module[]; selling: boolean; dev: boolean }
export interface Autopilot { stopped: boolean; cancel_window_min: number; modules: Record<string, { mode: Mode; paused: boolean }> }
export interface Ev { id: number; t: string; module: string; kind: "done" | "auto" | "alert" | "blocked"; text: string; sub: string }
export interface Action { id: number; module: string; title: string; detail: string; money: number; status: string; left?: number; type?: string; project_id?: number; approval?: boolean; open_only?: boolean }
export interface Worker { id: number; name: string; online: boolean; last_seen: number | null; info: Record<string, unknown> }
export interface Job {
  id: number; project_id: number; title: string; kind: string; label: string; status: "queued" | "running" | "done" | "failed" | "cancelled";
  progress: number; message: string; created: string; started: string | null; ended: string | null;
  params: { rs_path?: string }; result: Record<string, string>;
}
export interface Tower {
  workers: Worker[]; jobs: Job[]; runs: RunRow[];
  autopilot: Autopilot; needs: Action[]; pending: Action[]; feed: Ev[]; ge_up: boolean;
  kpi: { clients: number; projects: Record<string, number>; ge_products: number; ge_running: number; needs: number; pending: number };
}
export interface Service { sid: string; name: string; grp: string; unit: string; price: number; engine: string; steps: [string, Who, string?][] }
export interface Pack { pid: string; name: string; tag: string; billing: string; price: number; popular: number; items: [string, number, string][] }
export type Who = "engine" | "you" | "client" | "pc";
export interface Client { id: number; name: string; industry: string; website: string; location: string; status: string; notes: string; active_projects: number; order_total: number }
export type RunStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export interface Run { id: number; status: RunStatus; error: string | null; ended: string | null; usd: number | null; secs: number | null; redo: number; note: string; has_out: boolean }
export interface RunRow { id: number; status: RunStatus; kind: string; started: string | null; created: string; ended: string | null; error: string | null; project_id: number; name: string; title: string }
export interface Step { id: number; idx: number; name: string; who: Who; kind: string; run: Run | null; draft: { id: number; ended: string | null; secs: number | null } | null; state: "done" | "now" | "todo" | "wait"; note: string; updated: string }
/** engine step that HQ runs by itself (draft or Growth Engine) vs. one done by hand until accounts are connected */
export const autoStep = (s: Step) => s.who === "engine" && (s.kind.startsWith("draft") || s.kind.startsWith("ge:"));
export const isApproval = (s: Step) => s.who === "you" && /approv/i.test(s.name);
export interface Project { rs_path: string; id: number; client_id: number; client: string; location: string; industry: string; sid: string; title: string; qty: number; due: string; status: string; created: string; steps: Step[] }

export const inr = (n: number) => (n ? `₹${n.toLocaleString("en-IN")}` : "Quote");
export const WHO: Record<Who, { l: string; c: string }> = {
  engine: { l: "Auto", c: "var(--lime)" }, you: { l: "You", c: "var(--amb)" }, client: { l: "Client", c: "var(--blu)" }, pc: { l: "PC · Reel Studio", c: "#c58bff" },
};
export const hhmm = (t: string) => (t || "").slice(11, 16);
