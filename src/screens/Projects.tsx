import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, inr, WHO, type Client, type Project, type Who } from "../api";
import { useHq } from "../App";

const STATE_ICON = { done: "✓", now: "●", wait: "…", todo: "" } as const;

function AddClient({ onDone }: { onDone: () => void }) {
  const { toast } = useHq();
  const [f, setF] = useState({ name: "", industry: "", website: "", location: "", notes: "" });
  const add = useMutation({ mutationFn: () => api("/agency/clients", f), onSuccess: () => { toast("Client added"); onDone(); }, onError: (e: Error) => toast(e.message) });
  const inp = (k: keyof typeof f, ph: string) => <input className="inp" placeholder={ph} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ marginBottom: 6 }} />;
  return (
    <div style={{ padding: "6px 8px 10px" }}>
      {inp("name", "Business name *")}{inp("industry", "Industry (dental, real estate, HRMS…)")}{inp("website", "Website")}{inp("location", "City / region")}
      <button className="btn pri" disabled={!f.name || add.isPending} onClick={() => add.mutate()}>Save client</button>
    </div>
  );
}

export default function Projects() {
  const { toast } = useHq();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const projects = useQuery<Project[]>({ queryKey: ["projects"], queryFn: () => api("/agency/projects") });
  const clients = useQuery<Client[]>({ queryKey: ["clients"], queryFn: () => api("/agency/clients") });
  const step = useMutation({
    mutationFn: (b: { id: number; state: string }) => api(`/agency/steps/${b.id}`, { state: b.state }),
    onSuccess: () => { qc.invalidateQueries(); toast("Step updated"); },
  });
  const list = projects.data ?? [];
  const active = list.filter((p) => p.status === "active");
  const curId = Number(sp.get("p")) || active[0]?.id || list[0]?.id;
  const p = list.find((x) => x.id === curId);
  const waitingYou = active.filter((x) => x.steps.some((s) => s.state === "now" && s.who === "you")).length;
  const retainers = (clients.data ?? []).reduce((a, c) => a + (c.order_total || 0), 0);

  return (
    <>
      <div className="grid g4">
        <div className="card kpi"><b>{clients.data?.length ?? 0}</b><small>Clients</small></div>
        <div className="card kpi"><b>{inr(retainers) === "Quote" ? "₹0" : inr(retainers)}</b><small>Active order value</small></div>
        <div className="card kpi"><b>{active.length}</b><small>Active projects · {waitingYou} waiting on you</small></div>
        <div className="card kpi"><b className="muted">PC worker</b><small>Studio Worker comes in the next milestone</small></div>
      </div>

      <div className="split" style={{ marginTop: 16, gridTemplateColumns: "minmax(0,1fr) minmax(0,1.5fr)" }}>
        <div>
          <div className="card" style={{ padding: 8 }}>
            <div className="ch" style={{ padding: "6px 8px 0" }}>PROJECTS<Link className="btn r" to="/services">+ New order</Link></div>
            {list.map((x) => {
              const d = x.steps.filter((s) => s.state === "done").length, now = x.steps.find((s) => s.state === "now");
              return (
                <div key={x.id} className={`prj ${x.id === curId ? "on" : ""}`} onClick={() => setSp({ p: String(x.id) })}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}><b style={{ flex: 1 }}>{x.title}</b>{x.status === "done" && <span className="pill ok">done</span>}</div>
                  <small>{x.client}</small>
                  <div className="pbar"><i style={{ width: `${(100 * d) / x.steps.length}%` }} /></div>
                  {now && <small>Now: {now.name} · <span style={{ color: WHO[now.who].c, fontWeight: 700 }}>{WHO[now.who].l}</span></small>}
                </div>
              );
            })}
            {!list.length && <p className="muted sm" style={{ padding: 8 }}>No projects yet. Add a client, then sell a package or single jobs in Services.</p>}
          </div>

          <div className="card" style={{ marginTop: 12, padding: 8 }}>
            <div className="ch" style={{ padding: "6px 8px 0" }}>CLIENTS<button className="btn r" onClick={() => setAdding(!adding)}>{adding ? "Close" : "+ Add"}</button></div>
            {adding && <AddClient onDone={() => { setAdding(false); qc.invalidateQueries({ queryKey: ["clients"] }); }} />}
            <table className="t"><tbody>{(clients.data ?? []).map((c) => (
              <tr key={c.id}><td><b>{c.name}</b><div className="muted sm">{[c.industry, c.location].filter(Boolean).join(" · ")}</div></td>
                <td className="sm">{c.active_projects} active</td><td><span className={`pill ${c.status === "active" ? "ok" : ""}`}>{c.status}</span></td></tr>
            ))}</tbody></table>
          </div>
        </div>

        <div>
          {p ? (
            <div className="card">
              <h2 style={{ margin: 0, fontSize: 19 }}>{p.title}</h2>
              <div className="muted sm">{p.client}{p.location ? ` · ${p.location}` : ""} · {p.steps.filter((s) => s.state === "done").length}/{p.steps.length} steps · started {p.created.slice(0, 10)}</div>
              <div className="legend">{(Object.keys(WHO) as Who[]).map((k) => <span key={k}><i style={{ background: WHO[k].c }} />{WHO[k].l}</span>)}</div>
              <div className="steps">
                {p.steps.map((s) => (
                  <div key={s.id} className={`stp ${s.state}`}>
                    <span className="sd" style={{ borderColor: WHO[s.who].c, background: s.state === "done" ? WHO[s.who].c : undefined }}>{STATE_ICON[s.state]}</span>
                    <div style={{ flex: 1, minWidth: 0 }}><b>{s.name}</b>{s.note && <small>{s.note}</small>}</div>
                    <span className="who" style={{ color: WHO[s.who].c }}>{WHO[s.who].l}</span>
                    {s.state === "now" && <button className="btn pri" disabled={step.isPending} onClick={() => step.mutate({ id: s.id, state: "done" })}>Mark done</button>}
                  </div>
                ))}
              </div>
              <p className="muted sm" style={{ margin: "12px 0 0" }}>Auto steps will run by themselves once each engine is connected (Growth Engine first). For now you mark steps done.</p>
            </div>
          ) : <div className="card muted">Pick a project.</div>}
        </div>
      </div>
    </>
  );
}
