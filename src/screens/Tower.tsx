import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, hhmm, type Action, type Tower as T } from "../api";
import { MODULE_INFO } from "../modules";
import { useHq } from "../App";
import { Empty, Sec, Sheet } from "../ui";

const tooLate = (e: Error) => (e instanceof ApiError && e.status === 409 ? "Too late — it already ran or was decided" : e.message);

const KIND_ICON = { done: "✓", auto: "⚡", alert: "!", blocked: "✋" } as const;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function ModTag({ id }: { id: string }) {
  const { mod } = useHq();
  return <span className="tag" style={{ background: mod(id)?.color ?? "#888" }}>{MODULE_INFO[id]?.short ?? id}</span>;
}

function Need({ n }: { n: Action }) {
  const { toast, ask } = useHq();
  const qc = useQueryClient();
  const [sheet, setSheet] = useState(false);
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (v: { d: "approve" | "cancel"; note: string }) => api(`/actions/${n.id}/${v.d}`, { note: v.note }),
    onSuccess: (_x, { d }) => { setSheet(false); setNote(""); qc.invalidateQueries(); toast(d === "approve" ? "Approved" : "Rejected"); },
    onError: (e: Error) => toast(tooLate(e)),
  });
  return (
    <div className="need">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <ModTag id={n.module} />
        <div className="grow"><div className="t">{n.title}</div>{n.detail && <div className="d">{n.detail}</div>}</div>
        {!!n.money && <span className="pill warn">money</span>}
      </div>
      <div className="acts">
        {n.type === "step"
          ? <Link className="btn pri" to={`/projects/${n.project_id}`}>Open project</Link>
          : <>
              <button className="btn rej" disabled={decide.isPending} onClick={async () => {
                const r = await ask({ title: "Reject this?", body: n.title, ok: "Reject", danger: true, reason: true });
                if (r) decide.mutate({ d: "cancel", note: r === "yes" ? "" : r });
              }}>Reject</button>
              <button className="btn pri" onClick={() => (n.money ? setSheet(true) : decide.mutate({ d: "approve", note: "" }))} disabled={decide.isPending}>Approve</button>
            </>}
      </div>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Approve in your own words">
        <p className="muted sm" style={{ marginTop: 0 }}>{n.title}{n.detail ? ` · ${n.detail}` : ""}</p>
        <textarea className="inp" placeholder="e.g. haan, budget ₹480/day kar do" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn pri block" style={{ marginTop: 12 }} disabled={note.trim().split(/\s+/).length < 2 || decide.isPending}
          onClick={() => decide.mutate({ d: "approve", note })}>Approve</button>
      </Sheet>
    </div>
  );
}

function Pending({ a, stopped, total, offline }: { a: Action; stopped: boolean; total: number; offline: boolean }) {
  const { toast } = useHq();
  const qc = useQueryClient();
  const [left, setLeft] = useState(a.left ?? 0);
  useEffect(() => setLeft(a.left ?? 0), [a.left]);
  useEffect(() => {
    if (stopped) return;
    const t = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => window.clearInterval(t);
  }, [stopped]);
  const cancel = useMutation({
    mutationFn: () => api(`/actions/${a.id}/cancel`, {}),
    onSuccess: () => { qc.invalidateQueries(); toast("Cancelled"); },
    onError: (e: Error) => toast(`Could not cancel: ${tooLate(e)}`),
  });
  const C = 2 * Math.PI * 17, frac = Math.min(1, left / Math.max(60, total));
  return (
    <div className="pend">
      <div className="ring">
        <svg viewBox="0 0 40 40" width="40" height="40">
          <circle cx="20" cy="20" r="17" fill="none" stroke="var(--s3)" strokeWidth="3" />
          <circle cx="20" cy="20" r="17" fill="none" stroke="var(--amb)" strokeWidth="3" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} transform="rotate(-90 20 20)" strokeLinecap="round" />
        </svg>
        <span>{stopped ? "held" : left ? fmt(left) : "now"}</span>
      </div>
      <div className="grow">
        <div className="t">{a.title}</div>
        <div className="d"><ModTag id={a.module} /> {a.detail}</div>
      </div>
      <button className="btn dan" disabled={cancel.isPending || offline} onClick={() => cancel.mutate()} title={offline ? "Offline — can't cancel" : undefined}>Cancel</button>
    </div>
  );
}

export default function Tower() {
  const { mod, ap } = useHq();
  const [all, setAll] = useState(false);
  const t = useQuery<T>({ queryKey: ["tower"], queryFn: () => api("/tower") });
  if (!t.data) return t.isError
    ? <Empty title="Can't reach HQ">Check your connection.<div style={{ marginTop: 12 }}><button className="btn" onClick={() => t.refetch()}>Retry</button></div></Empty>
    : <div className="muted">Loading…</div>;
  const d = t.data, k = d.kpi, offline = t.isError, stopped = !!d.autopilot.stopped;
  const win = (d.autopilot.cancel_window_min || 15) * 60;
  const worker = d.workers?.[0];
  const activeJobs = (d.jobs ?? []).filter((j) => j.status === "running" || j.status === "queued");
  const activeRuns = (d.runs ?? []).filter((r) => r.status === "running" || r.status === "queued");
  const feed = all ? d.feed : d.feed.slice(0, 12);

  const left = (
    <div>
      {offline && <div className="banner"><span className="grow"><b>Offline.</b> Last update {new Date(t.dataUpdatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} — queued actions still run on the server; you can't cancel until you're back online.</span>
        <button className="btn sm" onClick={() => t.refetch()}>Retry</button></div>}
      <Sec right={d.needs.length ? <span className="pill lime">{d.needs.length}</span> : null}>Needs you</Sec>
      {d.needs.length ? d.needs.map((n) => <Need key={`${n.type}${n.id}`} n={n} />)
        : <Empty title="All clear">Nothing is waiting for you right now.</Empty>}

      {d.pending.length > 0 && <>
        <Sec right={<span className="muted xs">{stopped ? "held while stopped" : "runs unless you cancel"}</span>}>About to run</Sec>
        <div className="list">{d.pending.map((a) => <Pending key={a.id} a={a} stopped={stopped || !!ap?.modules?.[a.module]?.paused} total={win} offline={offline} />)}</div>
      </>}

      <Sec>Today</Sec>
      <div className="kpis">
        <Link to="/projects" className="kpi" style={{ color: "inherit" }}><b>{k.projects.active || 0}</b><small>Active projects · {k.clients} clients</small></Link>
        <Link to="/projects" className="kpi" style={{ color: "inherit" }}>
          <b style={{ color: worker?.online ? "var(--grn)" : "var(--mut)" }}>{worker ? (worker.online ? "Online" : "Offline") : "Not set up"}</b>
          <small>PC Studio Worker · {activeJobs.length} jobs</small></Link>
        <Link to="/ge" className="kpi" style={{ color: "inherit" }}>
          <b style={{ color: d.ge_up ? undefined : "var(--red)" }}>{d.ge_up ? k.ge_products : "Off"}</b>
          <small>{d.ge_up ? `Growth Engine products · ${k.ge_running} running` : "Growth Engine not running"}</small></Link>
        <Link to="/autopilot" className="kpi" style={{ color: "inherit" }}><b>{d.autopilot.cancel_window_min} min</b><small>Cancel window</small></Link>
      </div>

      {(activeJobs.length > 0 || activeRuns.length > 0) && <>
        <Sec>Working now</Sec>
        <div className="list">{activeRuns.map((r) => (
          <Link key={`r${r.id}`} to={`/projects/${r.project_id}`} className="item">
            <div className="grow"><span className="t">{r.name}</span><span className="s ellipsis">{r.title} · {r.kind.startsWith("ge:") ? "Growth Engine" : "engine draft"} · VPS</span></div>
            <span className={`pill ${r.status === "running" ? "warn" : ""}`}>{stopped ? "held" : r.status === "running" ? "writing…" : "queued"}</span>
          </Link>
        ))}{activeJobs.map((j) => (
          <Link key={j.id} to={`/projects/${j.project_id}`} className="item">
            <div className="grow"><span className="t">{j.label}</span><span className="s ellipsis">{j.title} · {j.message || j.status}</span>
              <div className="pbar" style={{ marginTop: 8 }}><i style={{ width: `${j.progress}%` }} /></div></div>
            <span className={`pill ${j.status === "running" ? "warn" : ""}`}>{j.status === "running" ? `${j.progress}%` : "queued"}</span>
          </Link>
        ))}</div>
      </>}

      <div className="mobile-hide"><Sec>Modules</Sec></div>
      <div className="mods mobile-hide">
        {Object.keys(MODULE_INFO).filter((id) => mod(id)).map((id) => {
          const m = mod(id)!, st = ap?.modules?.[id];
          return (
            <Link key={id} to={MODULE_INFO[id].route} className="mod" style={{ ["--c" as string]: m.color }}>
              <b>{m.name}</b>
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                <span className={`pill ${st?.paused || stopped ? "bad" : st?.mode === "autopilot" ? "lime" : ""}`}>{stopped || st?.paused ? "paused" : st?.mode}</span>
                <span className="pill">{m.loc}</span>
              </div>
              <small>{MODULE_INFO[id].ready ? MODULE_INFO[id].auto[0] : "Screen coming later"}</small>
            </Link>
          );
        })}
      </div>
    </div>
  );

  const right = (
    <div className="sticky">
      <Sec>Activity</Sec>
      <div className="list feed">
        {feed.length ? feed.map((e) => (
          <div className="ev" key={e.id}>
            <span className={`k ${e.kind}`}>{KIND_ICON[e.kind] ?? "·"}</span>
            <div className="grow"><b>{e.text}</b><small><span style={{ color: mod(e.module)?.color, fontWeight: 700 }}>{MODULE_INFO[e.module]?.short ?? e.module}</span>{e.sub ? ` · ${e.sub}` : ""}</small></div>
            <time>{hhmm(e.t)}</time>
          </div>
        )) : <div className="ev"><span className="muted sm">No activity yet.</span></div>}
      </div>
      {d.feed.length > 12 && <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${d.feed.length}`}</button>}
    </div>
  );

  return <div className="cols">{left}{right}</div>;
}
