import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useHq } from "../App";
import { Empty, Sec, Sheet, useIsDesktop } from "../ui";

const STAGES: [string, string][] = [["classify", "Category"], ["brief", "Brief"], ["market", "Market"], ["funnel", "Funnel"], ["ads", "Ads"], ["landing", "Landing"], ["leads", "Leads"]];
const LOCAL = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const ST: Record<string, string> = { done: "ok", running: "warn", failed: "bad", todo: "" };
const STL: Record<string, string> = { done: "done", running: "running…", failed: "failed", todo: "not run" };

interface Prod { slug: string; name: string; oneliner: string; stages: Record<string, string>; ads: number; job: { running: boolean; cmd: string } | null }

function NewProduct({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useHq();
  const qc = useQueryClient();
  const nav = useNavigate();
  const blank = { name: "", url: "", oneliner: "", notes: "", run: true };
  const [f, setF] = useState(blank);
  const make = useMutation({
    mutationFn: () => api<{ slug: string }>("/ge/new", f),
    onSuccess: (r) => { toast(f.run ? "Created · analysis started (~25–40 min)" : "Created"); setF(blank); qc.invalidateQueries({ queryKey: ["ge"] }); onClose(); nav(`/ge/${r.slug}`); },
    onError: (e: Error) => toast(e.message),
  });
  return (
    <Sheet open={open} onClose={onClose} title="New product / client business">
      <label className="field" style={{ display: "block" }}><span className="lbl">Name *</span><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Smile Dental Clinic" /></label>
      <label className="field" style={{ display: "block" }}><span className="lbl">Website / app link</span><input className="inp" type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://…" /></label>
      <label className="field" style={{ display: "block" }}><span className="lbl">One line</span><input className="inp" value={f.oneliner} onChange={(e) => setF({ ...f, oneliner: e.target.value })} placeholder="What it does, for whom" /></label>
      <label className="field" style={{ display: "block" }}><span className="lbl">Notes</span><textarea className="inp" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Country, cities, price, goal, budget, language, channels" /></label>
      <label className="chk"><input type="checkbox" checked={f.run} onChange={(e) => setF({ ...f, run: e.target.checked })} />Start the full analysis now</label>
      <button className="btn pri block" style={{ marginTop: 10 }} disabled={!f.name.trim() || make.isPending} onClick={() => make.mutate()}>Create</button>
    </Sheet>
  );
}

function ProdRow({ x, on }: { x: Prod; on: boolean }) {
  const done = STAGES.filter(([s]) => x.stages[s] === "done").length;
  const running = Object.values(x.stages).includes("running");
  return (
    <Link to={`/ge/${x.slug}`} className={`item ${on ? "on" : ""}`}>
      <div className="grow">
        <span className="t ellipsis">{x.name}</span>
        <span className="s ellipsis">{x.oneliner || "not analysed yet"}</span>
        <div className="row" style={{ marginTop: 8 }}>
          <div className="dots">{STAGES.map(([s]) => <i key={s} className={x.stages[s]} />)}</div>
          <span className="xs muted">{running ? "running…" : `${done}/7`}</span>
        </div>
      </div>
      <span className="chev">›</span>
    </Link>
  );
}

function Detail({ slug }: { slug: string }) {
  const { toast } = useHq();
  const qc = useQueryClient();
  const [stage, setStage] = useState<string | null>(null);
  const [allAds, setAllAds] = useState(false);
  const d = useQuery<any>({ queryKey: ["ge", slug], queryFn: () => api(`/ge/product/${slug}`), refetchInterval: 5000 });
  const run = useMutation({
    mutationFn: (b: { stage: string; force?: boolean }) => api(`/ge/product/${slug}/run`, b),
    onSuccess: () => { setStage(null); qc.invalidateQueries({ queryKey: ["ge"] }); toast("Started"); },
    onError: (e: Error) => toast(e.message),
  });
  const grab = useMutation({
    mutationFn: () => api(`/ge/product/${slug}/grab`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ge"] }); toast("Grabbing the listing + screenshots (~30 s)"); },
    onError: (e: Error) => toast(e.message),
  });
  const [redoAll, setRedoAll] = useState(false);
  const stop = useMutation({ mutationFn: () => api(`/ge/product/${slug}/stop`, {}), onSuccess: () => { qc.invalidateQueries({ queryKey: ["ge"] }); toast("Stopped"); }, onError: (e: Error) => toast(e.message) });
  const p = d.data;
  if (d.isLoading) return <div className="muted">Loading…</div>;
  if (!p) return <Empty title="Product not found" />;
  const k = p.klass, f = p.funnel, t = f?.targets ?? {}, ads = p.ads_json;
  const busy = (p.job && p.job.running) || Object.values(p.stages).includes("running");
  const next = STAGES.find(([s]) => p.stages[s] !== "done");
  const sel = stage ? STAGES.find(([s]) => s === stage) : null;
  const metaAds: any[] = ads?.meta ?? [];
  const shots: string[] = (p.inputs ?? []).filter((x: string) => /^store\/(screenshot_|site_|icon)/.test(x) && /\.(png|jpe?g|webp)$/i.test(x));
  const anyDone = STAGES.some(([s]) => p.stages[s] === "done");

  return (
    <div className="stack">
      <div className="card hero">
        <h2>{p.name}</h2>
        <div className="meta">{p.oneliner || "Brief not written yet"}</div>
        <div className="muted xs" style={{ marginTop: 6 }}>{p.usage.calls} runs · {Math.round(p.usage.secs / 60)} min of analysis</div>
        <div className="row wrap" style={{ marginTop: 12, gap: 8 }}>
          {busy ? (p.job?.running ? <button className="btn dan" disabled={stop.isPending} onClick={() => stop.mutate()}>■ Stop run</button> : <span className="pill warn">running…</span>)
            : next ? <button className="btn pri" disabled={run.isPending} onClick={() => run.mutate({ stage: "all" })}>▶ Run remaining stages</button>
            : <span className="pill ok">all 7 stages done</span>}
          <a className="btn sm" href={`/api/gefile/report/${p.slug}`} target="_blank" rel="noopener">Report ↗</a>
          {p.files?.includes("out/05_landing/index.html") && <a className="btn sm" href={`/api/gefile/p/${p.slug}/out/05_landing/index.html`} target="_blank" rel="noopener">Landing ↗</a>}
          {LOCAL && <a className="btn sm ghost mobile-hide" href="http://127.0.0.1:8787" target="_blank" rel="noopener">GE dashboard ↗</a>}
        </div>
      </div>

      <div className="stagebar">
        {STAGES.map(([s, l], i) => (
          <button key={s} className={`stg ${p.stages[s]}`} onClick={() => !busy && setStage(s)} disabled={busy}>
            <small>0{i}</small><b>{l}</b><span className={`pill ${ST[p.stages[s]] ?? ""}`}>{STL[p.stages[s]] ?? p.stages[s]}</span>
          </button>
        ))}
      </div>

      <div className="card">
        <div className="row"><b className="grow">Real screens · {shots.length}</b>
          <button className="btn sm" disabled={busy || grab.isPending} onClick={() => grab.mutate()}>{shots.length ? "Grab again" : "Grab from link"}</button></div>
        {shots.length ? <div className="shots">{shots.map((x) => (
          <a key={x} href={`/api/gefile/p/${p.slug}/input/${x}`} target="_blank" rel="noopener"><img src={`/api/gefile/p/${p.slug}/input/${x}`} alt={x} loading="lazy" /></a>))}</div>
          : <p className="muted xs" style={{ margin: "6px 0 0" }}>Play Store / App Store link → listing + screenshots; a website → desktop + phone snapshots. The next run grabs them by itself.</p>}
        {shots.length > 0 && anyDone && !busy && <button className="btn block" style={{ marginTop: 10 }} onClick={() => setRedoAll(true)}>Redo all 7 stages with these screens</button>}
      </div>

      {k && (
        <div className="card" style={k.ads_allowed === false ? { borderColor: "rgba(245,185,66,.5)" } : undefined}>
          <b>Category</b>
          <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
            <span className="pill lime">{k.archetype}</span><span className="pill">{k.industry}{k.industry_new ? " · new draft" : ""}</span>
            {k.country && <span className="pill">{k.country}</span>}
            {k.ads_allowed === false && <span className="pill bad">paid ads not allowed</span>}
          </div>
          {(k.channels ?? []).length > 0 && <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>{k.channels.map((c: string) => <span key={c} className="pill ok">{c}</span>)}</div>}
          {k.regulation_summary && <details className="more" style={{ marginTop: 6 }}><summary>Rules for this business</summary><p className="sm muted" style={{ marginTop: 0 }}>{k.regulation_summary}</p></details>}
        </div>
      )}

      {f && (
        <div className="card">
          <b>Targets</b>
          <div className="g2" style={{ marginTop: 10 }}>
            <div className="mini"><b>₹{(f.daily_budget_inr ?? 0).toLocaleString("en-IN")}</b><small>Daily test budget{f.budget_is_proposal ? " (proposal)" : ""}</small></div>
            <div className="mini"><b>{t.cpl_inr != null ? `₹${t.cpl_inr}` : "—"}</b><small>Target cost per lead</small></div>
            <div className="mini"><b>₹{(t.cac_inr ?? 0).toLocaleString("en-IN")}</b><small>Target CAC</small></div>
            <div className="mini"><b>₹{(t.break_even_cac_inr ?? 0).toLocaleString("en-IN")}</b><small>Break-even CAC</small></div>
          </div>
          {(f.campaigns ?? []).length > 0 && <>
            <div className="sm b" style={{ margin: "14px 0 2px" }}>Campaign plan</div>
            {f.campaigns.map((c: any) => (
              <div key={c.name} className="kv"><div className="k"><div className="sm b ellipsis">{c.name}</div><div className="xs muted">{c.channel} · {c.objective}</div></div>
                <div className="v">₹{c.daily_inr}/day</div></div>
            ))}
          </>}
          <p className="muted xs" style={{ margin: "10px 0 0" }}>Live results appear once ad accounts are connected (later milestone).</p>
        </div>
      )}

      {p.brief?.open_questions?.length > 0 && (
        <div className="card">
          <details className="more" open><summary>Open questions for you · {p.brief.open_questions.length}</summary>
            <ol className="q">{p.brief.open_questions.map((x: string) => <li key={x}>{x}</li>)}</ol></details>
        </div>
      )}

      {metaAds.length > 0 && (
        <div className="card">
          <b>Ads</b> <span className="muted xs">{metaAds.length} Meta · {ads.google_rsa?.length ?? 0} Google groups · {ads.videos?.length ?? 0} video briefs</span>
          {(allAds ? metaAds : metaAds.slice(0, 5)).map((a) => (
            <div key={a.id} className="ad"><div className="row"><span className="pill">{a.id}</span><span className="xs muted grow ellipsis">{a.format}</span></div>
              <div className="h" style={{ marginTop: 6 }}>{a.hook}</div><div className="m">{a.headline}</div></div>
          ))}
          {metaAds.length > 5 && <button className="btn ghost block" onClick={() => setAllAds(!allAds)}>{allAds ? "Show less" : `Show all ${metaAds.length}`}</button>}
        </div>
      )}

      <Sheet open={redoAll} onClose={() => setRedoAll(false)} title="Redo all 7 stages?">
        <p className="muted sm" style={{ marginTop: 0 }}>Brief → leads are written again from the real listing + screens (~25–40 min, Claude plan, no spend). The current files move to versions/ (never lost).</p>
        <button className="btn pri block" disabled={run.isPending} onClick={() => { run.mutate({ stage: "all", force: true }); setRedoAll(false); }}>Redo all</button>
      </Sheet>

      <Sheet open={!!sel} onClose={() => setStage(null)} title={sel ? `${sel[1]} · ${STL[p.stages[sel[0]]] ?? p.stages[sel[0]]}` : ""}>
        {sel && <>
          <p className="muted sm" style={{ marginTop: 0 }}>{p.stages[sel[0]] === "done" ? "Redo this stage? The old files move to versions/ (never lost)." : "Run this stage now?"}</p>
          <button className="btn pri block" disabled={run.isPending || busy} onClick={() => run.mutate({ stage: sel[0], force: p.stages[sel[0]] === "done" })}>
            {p.stages[sel[0]] === "done" ? `Redo ${sel[1]}` : `Run ${sel[1]}`}</button>
        </>}
      </Sheet>
    </div>
  );
}

export default function GrowthEngine() {
  const { slug } = useParams();
  const desktop = useIsDesktop();
  const [adding, setAdding] = useState(false);
  const list = useQuery<Prod[]>({ queryKey: ["ge", "list"], queryFn: () => api("/ge/products") });
  if (slug && !desktop) return <Detail slug={slug} />;
  if (list.error) return <Empty title="Growth Engine is not running">It runs on the VPS next to HQ; check again in a minute.</Empty>;
  const cur = slug ?? (desktop ? list.data?.[0]?.slug : undefined);
  const listCol = (
    <div>
      <button className="btn pri block" style={{ marginBottom: 12 }} onClick={() => setAdding(true)}>+ New product / client business</button>
      {list.data?.length ? <div className="list">{list.data.map((x) => <ProdRow key={x.slug} x={x} on={desktop && x.slug === cur} />)}</div>
        : <Empty title="No products yet">Add a website or app; the engine writes the brief, market, funnel, ads, landing page and lead flow.</Empty>}
      <Sec>What it does</Sec>
      <p className="muted sm" style={{ margin: "0 2px" }}>7 stages: category → brief → market → funnel → ads → landing page → leads. Nothing goes live and nothing spends.</p>
    </div>
  );
  return (
    <>
      {desktop ? <div className="cols list-detail"><div>{listCol}</div><div>{cur ? <Detail key={cur} slug={cur} /> : null}</div></div> : listCol}
      <NewProduct open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
