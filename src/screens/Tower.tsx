import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, hhmm, type Action, type Tower as T } from "../api";
import { MODULE_INFO } from "../modules";
import { useHq } from "../App";

const KIND_ICON = { done: "✓", auto: "⚡", alert: "!", blocked: "✋" } as const;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function Pending({ a, stopped, total }: { a: Action; stopped: boolean; total: number }) {
  const { mod, toast } = useHq();
  const qc = useQueryClient();
  const [left, setLeft] = useState(a.left ?? 0);
  useEffect(() => setLeft(a.left ?? 0), [a.left]);
  useEffect(() => {
    if (stopped) return;
    const t = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => window.clearInterval(t);
  }, [stopped]);
  const cancel = useMutation({ mutationFn: () => api(`/actions/${a.id}/cancel`, {}), onSuccess: () => { qc.invalidateQueries(); toast("Cancelled. Logged in the feed."); } });
  const m = mod(a.module);
  const C = 2 * Math.PI * 14, frac = Math.min(1, left / Math.max(60, total));
  return (
    <div className="pend">
      <svg className="ring" viewBox="0 0 34 34">
        <circle cx="17" cy="17" r="14" fill="none" stroke="var(--s3)" strokeWidth="3" />
        <circle cx="17" cy="17" r="14" fill="none" stroke={m?.color} strokeWidth="3" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} transform="rotate(-90 17 17)" strokeLinecap="round" />
      </svg>
      <div>
        <b>{!!a.money && <span className="pill warn" style={{ marginRight: 6 }}>₹</span>}{a.title}</b>
        <small><span className="tag" style={{ background: m?.color, marginRight: 6 }}>{MODULE_INFO[a.module]?.short}</span>{a.detail}</small>
      </div>
      <span className="cd">{stopped ? "held" : left ? fmt(left) : "now"}</span>
      <button className="btn dan" disabled={cancel.isPending} onClick={() => cancel.mutate()}>✕ Cancel</button>
    </div>
  );
}

function Need({ n }: { n: Action }) {
  const { mod, toast } = useHq();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const m = mod(n.module);
  const decide = useMutation({
    mutationFn: (d: "approve" | "cancel") => api(`/actions/${n.id}/${d}`, { note }),
    onSuccess: (_x, d) => { qc.invalidateQueries(); toast(d === "approve" ? "Approved" : "Rejected"); },
    onError: (e: Error) => toast(e.message),
  });
  return (
    <div className="need">
      <span className="tag" style={{ background: m?.color }}>{MODULE_INFO[n.module]?.short}</span>
      <div><b>{n.title}</b><small>{n.detail}</small>
        {n.type === "action" && <input className="inp" style={{ marginTop: 6 }} placeholder={n.money ? "Your own words (needed for money)" : "Note (optional)"} value={note} onChange={(e) => setNote(e.target.value)} />}
      </div>
      {n.type === "step"
        ? <Link className="btn pri" to={`/projects?p=${n.project_id}`}>Open</Link>
        : <div style={{ display: "flex", gap: 6 }}><button className="btn pri" onClick={() => decide.mutate("approve")}>Approve</button><button className="btn" onClick={() => decide.mutate("cancel")}>Reject</button></div>}
    </div>
  );
}

export default function Tower() {
  const { mod, ap } = useHq();
  const t = useQuery<T>({ queryKey: ["tower"], queryFn: () => api("/tower"), refetchInterval: 4000 });
  if (!t.data) return <div className="muted">Loading…</div>;
  const d = t.data, k = d.kpi, stopped = !!d.autopilot.stopped;
  const win = (d.autopilot.cancel_window_min || 15) * 60;
  return (
    <>
      <div className="grid g4">
        <div className="card kpi"><b>{k.needs}</b><small>Things waiting on you</small></div>
        <div className="card kpi"><b>{k.pending}</b><small>About to run (cancel window)</small></div>
        <div className="card kpi"><b>{k.projects.active || 0}</b><small>Active projects · {k.clients} clients</small></div>
        <div className="card kpi"><b style={{ color: d.ge_up ? undefined : "var(--red)" }}>{d.ge_up ? k.ge_products : "off"}</b>
          <small>{d.ge_up ? `Growth Engine products · ${k.ge_running} running` : "Growth Engine not running"}</small></div>
      </div>

      <div className="split" style={{ marginTop: 16 }}>
        <div>
          <div className="card">
            <div className="ch">NEEDS YOU <span className="pill lime">{d.needs.length}</span><span className="r muted sm">only what autopilot may not do</span></div>
            {d.needs.length ? d.needs.map((n) => <Need key={`${n.type}${n.id}`} n={n} />) : <p className="muted sm">Nothing waiting on you.</p>}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="ch">ABOUT TO RUN <span className="pill warn">cancel window {d.autopilot.cancel_window_min} min</span><span className="r muted sm">{stopped ? "held: autopilot stopped" : "runs by itself unless you cancel"}</span></div>
            {d.pending.length ? d.pending.map((a) => <Pending key={a.id} a={a} stopped={stopped} total={win} />) : <p className="muted sm">Nothing queued.</p>}
          </div>

          <div className="grid g2" style={{ marginTop: 16 }}>
            {Object.keys(MODULE_INFO).filter((id) => mod(id)).map((id) => {
              const m = mod(id)!, st = ap?.modules?.[id];
              return (
                <Link key={id} to={MODULE_INFO[id].route} className="card tile" style={{ ["--c" as string]: m.color }}>
                  <div className="th"><span className={`hd ${MODULE_INFO[id].ready ? "ok" : "warn"}`} /><b>{m.name}</b>
                    <span className={`pill ${st?.paused || stopped ? "bad" : st?.mode === "autopilot" ? "lime" : ""}`}>{stopped || st?.paused ? "paused" : st?.mode}</span>
                    <span className="pill">{m.loc}</span></div>
                  <div className="st">{MODULE_INFO[id].ready ? MODULE_INFO[id].auto[0] : "Screen in the next milestone"}</div>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="card feed" style={{ position: "sticky", top: 76 }}>
          <div className="ch">LIVE FEED<span className="r muted sm">all modules</span></div>
          {d.feed.length ? d.feed.map((e) => {
            const m = mod(e.module);
            return (
              <div className="ev" key={e.id}>
                <time>{hhmm(e.t)}</time>
                <span className={`k ${e.kind}`}>{KIND_ICON[e.kind] ?? "·"}</span>
                <div><b>{e.text}</b><small><span style={{ color: m?.color, fontWeight: 700 }}>{MODULE_INFO[e.module]?.short ?? e.module}</span>{e.sub ? ` · ${e.sub}` : ""}</small></div>
              </div>
            );
          }) : <p className="muted sm">No events yet.</p>}
        </div>
      </div>
    </>
  );
}
