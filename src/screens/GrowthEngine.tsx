import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useHq } from "../App";

const STAGES: [string, string][] = [["classify", "Category"], ["brief", "Brief"], ["market", "Market"], ["funnel", "Funnel"], ["ads", "Ads"], ["landing", "Landing"], ["leads", "Leads"]];
const LOCAL = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const GE_DASH = "http://127.0.0.1:8787"; // full GE dashboard has no login → only linked when HQ runs on the PC

interface Prod { slug: string; name: string; oneliner: string; stages: Record<string, string>; ads: number; job: { running: boolean; cmd: string } | null }

function NewProduct({ onDone }: { onDone: (slug: string) => void }) {
  const { toast } = useHq();
  const [f, setF] = useState({ name: "", url: "", oneliner: "", notes: "", run: true });
  const make = useMutation({
    mutationFn: () => api<{ slug: string }>("/ge/new", f),
    onSuccess: (r) => { toast(`Created ${r.slug}${f.run ? " · analysis started" : ""}`); onDone(r.slug); },
    onError: (e: Error) => toast(e.message),
  });
  return (
    <div className="card">
      <div className="ch">NEW PRODUCT / CLIENT BUSINESS</div>
      <label className="lbl">Name *</label><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Smile Dental Clinic" />
      <label className="lbl" style={{ marginTop: 8 }}>Website / app link</label><input className="inp" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://…" />
      <label className="lbl" style={{ marginTop: 8 }}>One line</label><input className="inp" value={f.oneliner} onChange={(e) => setF({ ...f, oneliner: e.target.value })} />
      <label className="lbl" style={{ marginTop: 8 }}>Notes (country, cities, price, goal, budget, language, channels)</label>
      <textarea className="inp" rows={4} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}><input type="checkbox" checked={f.run} onChange={(e) => setF({ ...f, run: e.target.checked })} /> Start the full analysis now (~25–40 min)</label>
      <button className="btn pri" style={{ marginTop: 10 }} disabled={!f.name || make.isPending} onClick={() => make.mutate()}>Create</button>
    </div>
  );
}

export default function GrowthEngine() {
  const { toast } = useHq();
  const qc = useQueryClient();
  const list = useQuery<Prod[]>({ queryKey: ["ge", "list"], queryFn: () => api("/ge/products") });
  const [cur, setCur] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const slug = cur ?? list.data?.[0]?.slug ?? null;
  const d = useQuery<any>({ queryKey: ["ge", slug], queryFn: () => api(`/ge/product/${slug}`), enabled: !!slug && !adding });
  const run = useMutation({
    mutationFn: (b: { stage: string; force?: boolean }) => api(`/ge/product/${slug}/run`, b),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ge"] }); toast("Started"); },
    onError: (e: Error) => toast(e.message),
  });
  const stop = useMutation({ mutationFn: () => api(`/ge/product/${slug}/stop`, {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["ge"] }) });

  if (list.error) return <div className="card"><b>Growth Engine is not running</b><p className="muted">Start it on the PC: <code>python growth-engine/ge.py serve</code></p></div>;
  const p = d.data;
  const k = p?.klass, f = p?.funnel, t = f?.targets ?? {}, ads = p?.ads_json;
  const busy = p && ((p.job && p.job.running) || Object.values(p.stages).includes("running"));
  const next = p && STAGES.find(([s]) => p.stages[s] !== "done");

  return (
    <div className="split" style={{ gridTemplateColumns: "250px minmax(0,1fr)" }}>
      <div className="card" style={{ padding: 8 }}>
        <div className="ch" style={{ padding: "6px 8px 0" }}>PRODUCTS<button className="btn r" onClick={() => setAdding(true)}>+ New</button></div>
        {list.data?.map((x) => (
          <div key={x.slug} className={`prod ${x.slug === slug && !adding ? "on" : ""}`} onClick={() => { setCur(x.slug); setAdding(false); }}>
            <b>{x.name}</b>
            <div className="dots">{STAGES.map(([s]) => <i key={s} className={x.stages[s]} />)}</div>
          </div>
        ))}
        {!list.data?.length && <p className="muted sm" style={{ padding: 8 }}>No products yet.</p>}
      </div>

      <div style={{ minWidth: 0 }}>
        {adding ? <NewProduct onDone={(s) => { setAdding(false); setCur(s); qc.invalidateQueries({ queryKey: ["ge"] }); }} /> : !p ? <div className="muted">Loading…</div> : <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0, fontSize: 20 }}>{p.name}</h2>
            {busy && <span className="pill warn">running</span>}
            <span style={{ flex: 1 }} />
            {busy ? (p.job?.running ? <button className="btn dan" onClick={() => stop.mutate()}>■ Stop</button> : <span className="pill">running from CLI</span>)
              : next && <button className="btn pri" onClick={() => run.mutate({ stage: "all" })}>▶ Run remaining</button>}
            <a className="btn" href={`/api/gefile/report/${p.slug}`} target="_blank" rel="noopener">Report ↗</a>
            {p.files?.includes("out/05_landing/index.html") && <a className="btn" href={`/api/gefile/p/${p.slug}/out/05_landing/index.html`} target="_blank" rel="noopener">Landing ↗</a>}
            {LOCAL && <a className="btn" href={GE_DASH} target="_blank" rel="noopener">Full GE dashboard ↗</a>}
          </div>
          <p className="muted" style={{ margin: "0 0 12px" }}>{p.oneliner || "Brief not written yet"} · {p.usage.calls} runs · {Math.round(p.usage.secs / 60)} min</p>

          <div className="stages" style={{ gridTemplateColumns: "repeat(7,minmax(0,1fr))" }}>
            {STAGES.map(([s, l], i) => (
              <div className="stg" key={s} style={p.stages[s] !== "done" ? { opacity: 0.6 } : undefined}>
                <small>0{i}</small><b>{l}</b>
                <span className={`pill ${p.stages[s] === "done" ? "ok" : p.stages[s] === "running" ? "warn" : p.stages[s] === "failed" ? "bad" : ""}`}>{p.stages[s]}</span>
                {!busy && <button className="lnk sm" style={{ display: "block", width: "auto", marginTop: 6, color: "var(--mut)" }}
                  onClick={() => (p.stages[s] !== "done" || confirm(`Redo ${l}? Old files move to versions/.`)) && run.mutate({ stage: s, force: p.stages[s] === "done" })}>
                  {p.stages[s] === "done" ? "redo" : "run"}</button>}
              </div>
            ))}
          </div>

          {k && (
            <div className="card" style={{ marginBottom: 12, borderColor: k.ads_allowed ? undefined : "var(--amb)" }}>
              <div className="ch">CATEGORY</div>
              <p style={{ margin: 0 }}><span className="pill lime">{k.archetype}</span> <span className="pill">{k.industry}{k.industry_new ? " (new draft)" : ""}</span> <span className="pill">{k.country}</span>
                {" "}{(k.channels || []).map((c: string) => <span key={c} className="pill ok" style={{ marginRight: 4 }}>{c}</span>)}
                {!k.ads_allowed && <span className="pill bad">paid ads not allowed</span>}</p>
              <p className="muted sm" style={{ margin: "8px 0 0" }}>{k.regulation_summary?.slice(0, 320)}</p>
            </div>
          )}

          {f && (
            <div className="grid g4">
              <div className="card kpi"><b>₹{(f.daily_budget_inr ?? 0).toLocaleString("en-IN")}</b><small>Daily test budget{f.budget_is_proposal ? " (proposal)" : ""}</small></div>
              <div className="card kpi"><b>₹{t.cpl_inr ?? "—"}</b><small>Target cost per lead</small></div>
              <div className="card kpi"><b>₹{(t.cac_inr ?? 0).toLocaleString("en-IN")}</b><small>Target CAC</small></div>
              <div className="card kpi"><b>₹{(t.break_even_cac_inr ?? 0).toLocaleString("en-IN")}</b><small>Break-even CAC</small></div>
            </div>
          )}

          <div className="grid g2" style={{ marginTop: 12 }}>
            <div className="card">
              <div className="ch">CAMPAIGN PLAN ({f?.campaigns?.length ?? 0})</div>
              {f?.campaigns?.map((c: any) => <div key={c.name} className="rule"><span><b className="sm">{c.name}</b><br /><small className="muted">{c.channel} · {c.objective}</small></span><span className="sm">₹{c.daily_inr}/day</span></div>) ?? <p className="muted sm">Funnel not written yet.</p>}
              <p className="muted sm" style={{ margin: "10px 0 0" }}>Live results appear here once ad accounts are connected (next milestone).</p>
            </div>
            <div className="card">
              <div className="ch">OPEN QUESTIONS FOR YOU</div>
              {p.brief?.open_questions?.length ? <ol className="sm" style={{ margin: 0, paddingLeft: 18 }}>{p.brief.open_questions.map((x: string) => <li key={x} style={{ margin: "4px 0" }}>{x}</li>)}</ol> : <p className="muted sm">None.</p>}
            </div>
          </div>

          {ads?.meta?.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="ch">ADS ({ads.meta.length} Meta · {ads.google_rsa?.length ?? 0} Google groups · {ads.videos?.length ?? 0} video briefs)</div>
              <table className="t"><thead><tr><th>AD</th><th>HOOK</th><th>HEADLINE</th><th>FORMAT</th></tr></thead>
                <tbody>{ads.meta.slice(0, 15).map((a: any) => <tr key={a.id}><td><b>{a.id}</b></td><td>{a.hook}</td><td className="muted">{a.headline}</td><td className="sm">{a.format}</td></tr>)}</tbody></table>
            </div>
          )}
        </>}
      </div>
    </div>
  );
}
