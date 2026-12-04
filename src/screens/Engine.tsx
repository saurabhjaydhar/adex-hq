import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, autoStep, type Step } from "../api";
import { useHq } from "../App";
import { Md, Sheet } from "../ui";

/* M2b: engine steps (drafts written on the VPS by Claude, or Growth Engine stages) inside a project. */

const RUN_L = { queued: "waiting", running: "writing…", done: "draft ready", failed: "failed", cancelled: "stopped" } as const;
const RUN_C = { queued: "", running: "warn", done: "ok", failed: "bad", cancelled: "" } as const;

export const runBusy = (s: Step) => !!s.run && (s.run.status === "queued" || s.run.status === "running");

export function RunChip({ s }: { s: Step }) {
  if (s.who !== "engine") return null;
  if (!autoStep(s)) return <span className="pill xs">by hand for now</span>;
  if (!s.run) return <span className="pill xs">{s.kind.startsWith("ge:") ? "Growth Engine" : "auto draft"}</span>;
  if (s.run.status === "done") return <span className="pill xs ok">draft ready</span>;
  return <span className={`pill xs ${RUN_C[s.run.status]}`}>{s.run.redo ? "redo " : ""}{RUN_L[s.run.status]}</span>;
}

interface RunOut { id: number; status: string; text: string; ended: string | null; usd: number | null; secs: number | null; error: string | null }

export function DraftSheet({ s, open, onClose }: { s: Step; open: boolean; onClose: () => void }) {
  const { toast } = useHq();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [redo, setRedo] = useState(false);
  const rid = s.draft?.id;  // the latest FINISHED draft (a running / failed redo does not hide it)
  const out = useQuery<RunOut>({ queryKey: ["run", rid], queryFn: () => api(`/agency/runs/${rid}/output`), enabled: open && !!rid });
  const again = useMutation({
    mutationFn: () => api(`/agency/steps/${s.id}/run`, { note: note.trim() }),
    onSuccess: async () => { setNote(""); setRedo(false); await qc.invalidateQueries({ queryKey: ["projects"] }); toast("Engine is redoing it"); onClose(); },
    onError: (e: Error) => toast(e.message),
  });
  const text = out.data?.text ?? "";
  const ge = /<!-- ge:([a-z0-9-]+) -->/.exec(text)?.[1];
  const copy = async () => {
    try { await navigator.clipboard.writeText(text.replace(/<!--[\s\S]*?-->/g, "").trim()); toast("Copied"); } catch { toast("Copy not allowed here"); }
  };
  return (
    <Sheet open={open} onClose={onClose} title={s.name}>
      {out.data && <p className="muted xs" style={{ marginTop: 0 }}>Engine draft · {out.data.ended?.slice(0, 16).replace("T", " ")}{out.data.secs ? ` · ${Math.max(1, Math.round(out.data.secs / 60))} min` : ""}</p>}
      {runBusy(s) && <p className="live" style={{ marginTop: 0 }}><i />A redo is running — this is the previous draft.</p>}
      {!!s.run?.redo && (s.run.status === "failed" || s.run.status === "cancelled") && <p className="err sm" style={{ marginTop: 0 }}>The last redo {s.run.status}{s.run.error ? `: ${s.run.error}` : ""} — this is the previous draft.</p>}
      {!rid ? <p className="muted sm">No draft yet.</p>
        : out.isLoading ? <p className="muted sm">Loading…</p>
        : out.isError ? <p className="err sm">{(out.error as Error).message}</p>
        : <Md text={text} />}
      {ge && <Link className="btn block" style={{ marginTop: 10 }} to={`/ge/${ge}`} onClick={onClose}>Open in Growth →</Link>}
      {redo && <textarea className="inp" style={{ marginTop: 12 }} placeholder="What should change? e.g. shorter, more Hinglish, add EMI offer" value={note} onChange={(e) => setNote(e.target.value)} />}
      <div className="row" style={{ marginTop: 12 }}>
        {!!text && <button className="btn grow" onClick={copy}>Copy</button>}
        {autoStep(s) && (redo
          ? <button className="btn pri grow" disabled={again.isPending || runBusy(s)} onClick={() => again.mutate()}>Redo draft</button>
          : <button className="btn grow" disabled={runBusy(s)} onClick={() => setRedo(true)}>Redo with a note</button>)}
      </div>
    </Sheet>
  );
}

/** Body of the NOW box when the current step belongs to the engine. */
export function EngineNow({ s, onMarkDone, busy, active }: { s: Step; onMarkDone: () => void; busy: boolean; active: boolean }) {
  const { toast, ap } = useHq();
  const qc = useQueryClient();
  const manualMode = ap?.modules?.adex?.mode === "manual";
  const held = !!ap?.stopped || !!ap?.modules?.adex?.paused;
  const done = async (msg: string) => { await qc.invalidateQueries({ queryKey: ["projects"] }); qc.invalidateQueries({ queryKey: ["tower"] }); toast(msg); };
  const start = useMutation({ mutationFn: () => api(`/agency/steps/${s.id}/run`, {}), onSuccess: () => done("Engine started"), onError: (e: Error) => toast(e.message) });
  const stop = useMutation({
    mutationFn: () => api(`/agency/runs/${s.run!.id}/cancel`, {}), onSuccess: () => done("Engine stopped"),
    onError: (e: Error) => toast(e instanceof ApiError && e.status === 409 ? "It already finished — refresh" : e.message),
  });
  const r = s.run;
  if (!autoStep(s)) return (
    <>
      <p className="muted sm" style={{ margin: "6px 0 0" }}>By hand for now — this needs connected ad / WhatsApp / phone accounts (a later milestone). Do it, then mark it done.</p>
      <button className="btn pri block" style={{ marginTop: 12 }} disabled={busy} onClick={onMarkDone}>Done: {s.name}</button>
    </>
  );
  if (r && (r.status === "queued" || r.status === "running")) return (
    <>
      <div className="live"><i />{held ? "Held — Stop all / Adex paused. Continues when you resume."
        : r.status === "queued" ? "Waiting for a free engine slot…"
        : s.kind.startsWith("ge:") ? "Growth Engine is working on this (5–20 min)…" : "The engine is writing this (1–5 min)…"}</div>
      <button className="btn block" style={{ marginTop: 10 }} disabled={stop.isPending} onClick={() => stop.mutate()}>Stop</button>
    </>
  );
  if (r && (r.status === "failed" || r.status === "cancelled")) return (
    <>
      <p className={`sm ${r.status === "failed" ? "err" : "muted"}`} style={{ margin: "6px 0 0" }}>{r.status === "failed" ? "Failed" : "Stopped"}{r.error ? `: ${r.error}` : ""}</p>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn pri grow" disabled={start.isPending || held} onClick={() => start.mutate()}>Retry</button>
        <button className="btn grow" disabled={busy} onClick={onMarkDone}>Mark done manually</button>
      </div>
    </>
  );
  if (!r && active && !manualMode && !held) return <div className="live"><i />Starting…</div>;
  return (
    <>
      <p className="muted sm" style={{ margin: "6px 0 0" }}>{held ? "Stop all / Adex paused — the engine waits."
        : manualMode ? "Adex is in manual mode — the engine waits for your tap." : "The engine is not on this step right now."}</p>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn pri grow" disabled={start.isPending || held} onClick={() => start.mutate()}>▶ Run the engine</button>
        {s.draft && <button className="btn grow" disabled={busy} onClick={onMarkDone}>Mark done</button>}
      </div>
    </>
  );
}

/** Approvals (Script approval, Plan approval, Launch…) need the owner's own words. */
export function ApproveSheet({ s, open, onClose, onApprove, busy, draft }: {
  s: Step; open: boolean; onClose: () => void; onApprove: (note: string) => void; busy: boolean; draft?: Step;
}) {
  const [note, setNote] = useState("");
  const [read, setRead] = useState(false);
  const ok = note.trim().split(/\s+/).filter(Boolean).length >= 2;
  return (
    <>
      <Sheet open={open && !read} onClose={onClose} title={`${s.name}`}>
        <p className="muted sm" style={{ marginTop: 0 }}>Approve in your own words — they are saved with the project.</p>
        {draft?.draft && <button className="btn block" style={{ marginBottom: 10 }} onClick={() => setRead(true)}>Read the draft: {draft.name}</button>}
        <textarea className="inp" placeholder="e.g. script theek hai, hook thoda chhota karo" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn pri block" style={{ marginTop: 12 }} disabled={!ok || busy} onClick={() => onApprove(note.trim())}>Approve</button>
      </Sheet>
      {draft && <DraftSheet s={draft} open={open && read} onClose={() => setRead(false)} />}
    </>
  );
}
