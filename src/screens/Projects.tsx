import { useState } from "react";
import { CLIENTS, PROJECTS, WORKER, inr, type Who } from "../agency";
import { useHq } from "../App";

const WHO: Record<Who, { l: string; c: string }> = {
  engine: { l: "Auto", c: "var(--lime)" }, you: { l: "You", c: "var(--amb)" }, client: { l: "Client", c: "var(--blu)" }, pc: { l: "PC · Reel Studio", c: "#c58bff" },
};
const STATE_ICON = { done: "✓", now: "●", wait: "…", todo: "" } as const;

export default function Projects() {
  const { toast } = useHq();
  const [cur, setCur] = useState(PROJECTS[0].id);
  const p = PROJECTS.find((x) => x.id === cur)!;
  const done = p.steps.filter((s) => s.state === "done").length;
  const mrr = CLIENTS.reduce((a, c) => a + c.mrr, 0);
  return (
    <>
      <div className="grid g4">
        <div className="card kpi"><b>{CLIENTS.length}</b><small>Clients · 1 onboarding · 1 proposal</small></div>
        <div className="card kpi"><b>{inr(mrr)}</b><small>Monthly retainers</small></div>
        <div className="card kpi"><b>{PROJECTS.length}</b><small>Open projects · 2 waiting on you</small></div>
        <div className="card kpi"><b style={{ color: WORKER.online ? "var(--grn)" : "var(--red)" }}>{WORKER.online ? "PC online" : "PC offline"}</b><small>Studio worker · {WORKER.queue.length} jobs queued</small></div>
      </div>

      <div className="split" style={{ marginTop: 16, gridTemplateColumns: "minmax(0,1fr) minmax(0,1.5fr)" }}>
        <div>
          <div className="card" style={{ padding: 8 }}>
            <div className="ch" style={{ padding: "6px 8px 0" }}>PROJECTS<button className="btn r" onClick={() => toast("New: pick client + package or single job")}>+ New</button></div>
            {PROJECTS.map((x) => {
              const d = x.steps.filter((s) => s.state === "done").length;
              const now = x.steps.find((s) => s.state === "now");
              return (
                <div key={x.id} className={`prj ${x.id === cur ? "on" : ""}`} onClick={() => setCur(x.id)}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}><b style={{ flex: 1 }}>{x.title}</b><span className="muted sm">{x.due}</span></div>
                  <small>{x.client} · {x.service}</small>
                  <div className="pbar"><i style={{ width: `${(100 * d) / x.steps.length}%` }} /></div>
                  {now && <small>Now: {now.name} · <span style={{ color: WORKER && WHO[now.who].c, fontWeight: 700 }}>{WHO[now.who].l}</span></small>}
                </div>
              );
            })}
          </div>

          <div className="card" style={{ marginTop: 12 }}>
            <div className="ch">CLIENTS</div>
            <table className="t">
              <tbody>{CLIENTS.map((c) => (
                <tr key={c.id}><td><b>{c.name}</b><div className="muted sm">{c.industry} · {c.where}</div></td><td className="sm">{c.pack}</td>
                  <td><span className={`pill ${c.status === "active" ? "ok" : c.status === "onboarding" ? "warn" : ""}`}>{c.status}</span></td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>

        <div>
          <div className="card">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <h2 style={{ margin: 0, fontSize: 19 }}>{p.title}</h2>
                <div className="muted sm">{p.client} · {p.service} · {p.city} · due {p.due} · {done}/{p.steps.length} steps</div>
              </div>
              <button className="btn" onClick={() => toast("Client portal link (later)")}>Client view ↗</button>
            </div>
            <div className="legend">{(Object.keys(WHO) as Who[]).map((k) => <span key={k}><i style={{ background: WHO[k].c }} />{WHO[k].l}</span>)}</div>
            <div className="steps">
              {p.steps.map((s, i) => (
                <div key={i} className={`stp ${s.state}`}>
                  <span className="sd" style={{ borderColor: WHO[s.who].c, background: s.state === "done" ? WHO[s.who].c : undefined }}>{STATE_ICON[s.state]}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{s.name}</b>{s.note && <small>{s.note}</small>}
                  </div>
                  <span className="who" style={{ color: WHO[s.who].c }}>{WHO[s.who].l}</span>
                  {s.state === "now" && s.who === "you" && <button className="btn pri" onClick={() => toast("Opens scripts to approve (your own words)")}>Approve…</button>}
                </div>
              ))}
            </div>
          </div>

          <div className="card" style={{ marginTop: 12 }}>
            <div className="ch">STUDIO WORKER · {WORKER.host.toUpperCase()}<span className="r"><span className="pill ok">online</span> <span className="pill">{WORKER.concurrency} CPU/GPU</span></span></div>
            {WORKER.queue.map((q) => (
              <div key={q.job} className="qrow" style={{ alignItems: "center" }}>
                <span style={{ flex: 1 }}>{q.job}</span>
                <div className="pbar" style={{ width: 120, margin: 0 }}><i style={{ width: `${q.pct}%` }} /></div>
                <b className="sm" style={{ width: 44, textAlign: "right" }}>{q.pct ? `${q.pct}%` : "queued"}</b>
              </div>
            ))}
            <p className="muted sm" style={{ margin: "10px 0 0" }}>Reel Studio stays on the PC. The worker pulls jobs from HQ when the PC is on, runs adex.py / build.py / proofs, and sends previews back for review. PC off → jobs wait.</p>
          </div>
        </div>
      </div>
    </>
  );
}
