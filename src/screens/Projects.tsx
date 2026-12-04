import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, autoStep, isApproval, WHO, type Client, type Project, type Step, type Who } from "../api";
import { useHq } from "../App";
import { Empty, Icon, Sheet, useIsDesktop } from "../ui";
import { StudioPanel } from "./Studio";
import { ApproveSheet, DraftSheet, EngineNow, RunChip } from "./Engine";

const STATE_ICON = { done: "✓", now: "●", wait: "…", todo: "" } as const;
type Filter = "active" | "you" | "done" | "clients";

export function AddClient({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: (id: number) => void }) {
  const { toast } = useHq();
  const qc = useQueryClient();
  const blank = { name: "", industry: "", website: "", location: "", notes: "" };
  const [f, setF] = useState(blank);
  const add = useMutation({
    mutationFn: () => api<{ id: number }>("/agency/clients", f),
    onSuccess: (r) => { toast("Client added"); setF(blank); qc.invalidateQueries(); onCreated?.(r.id); onClose(); },
    onError: (e: Error) => toast(e.message),
  });
  const fld = (k: keyof typeof blank, label: string, ph: string, type = "text") => (
    <label className="field" style={{ display: "block" }}><span className="lbl">{label}</span>
      <input className="inp" type={type} placeholder={ph} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );
  return (
    <Sheet open={open} onClose={onClose} title="New client">
      {fld("name", "Business name *", "Smile Dental Clinic")}
      {fld("industry", "Industry", "Dental, real estate, HRMS…")}
      {fld("website", "Website", "https://…", "url")}
      {fld("location", "City / region", "Pune, 8 km radius")}
      <button className="btn pri block" style={{ marginTop: 16 }} disabled={!f.name.trim() || add.isPending} onClick={() => add.mutate()}>Save client</button>
    </Sheet>
  );
}

function ProjectRow({ x, on }: { x: Project; on: boolean }) {
  const d = x.steps.filter((s) => s.state === "done").length, now = x.steps.find((s) => s.state === "now");
  const pct = x.steps.length ? (100 * d) / x.steps.length : 0;
  return (
    <Link to={`/projects/${x.id}`} className={`item prj ${on ? "on" : ""}`}>
      <div className="grow">
        <div className="row" style={{ gap: 8 }}><span className="t grow ellipsis">{x.title}</span>{x.status === "done" && <span className="pill ok">done</span>}</div>
        <span className="s ellipsis">{x.client}{x.location ? ` · ${x.location}` : ""}</span>
        <div className="pbar"><i style={{ width: `${pct}%` }} /></div>
        {now && <span className="s">Now: {now.name} · <span className="who" style={{ color: WHO[now.who].c }}>{WHO[now.who].l}</span></span>}
      </div>
      <span className="chev">›</span>
    </Link>
  );
}

function Detail({ p }: { p: Project }) {
  const { toast, ask } = useHq();
  const qc = useQueryClient();
  const [approving, setApproving] = useState(false);
  const [reading, setReading] = useState<Step | null>(null);
  const step = useMutation({
    mutationFn: (v: { id: number; note?: string }) => api(`/agency/steps/${v.id}`, { state: "done", note: v.note ?? "" }),
    onSuccess: async () => { setApproving(false); await qc.invalidateQueries(); toast("Step done"); },
    onError: (e: Error) => toast(e.message),
  });
  const done = p.steps.filter((s) => s.state === "done").length;
  const pct = p.steps.length ? (100 * done) / p.steps.length : 0;
  const now = p.steps.find((s) => s.state === "now");
  // the latest engine draft before the current step (what an approval is about)
  const draftBefore = now ? [...p.steps].reverse().find((s) => s.idx < now.idx && s.who === "engine" && s.draft) : undefined;
  const byHand = (s: Step) => s.who === "you" || (s.who === "engine" && !s.kind.startsWith("draft") && !s.kind.startsWith("ge:"));
  const markNow = async () => {
    if (!now) return;
    if (isApproval(now)) return setApproving(true);
    if (!byHand(now) && !(await ask({ title: `Mark “${now.name}” done yourself?`, body: `This step belongs to ${WHO[now.who].l}. Only mark it done if it is really finished.`, ok: "Mark done" }))) return;
    step.mutate({ id: now.id });
  };
  return (
    <div className="stack">
      <div className="card hero">
        <h2>{p.title}</h2>
        <div className="meta">{p.client}{p.location ? ` · ${p.location}` : ""} · started {p.created.slice(0, 10)}</div>
        <div className="row" style={{ marginTop: 12 }}>
          <div className="pbar grow"><i style={{ width: `${pct}%` }} /></div>
          <span className="sm b">{done}/{p.steps.length}</span>
        </div>
        {now ? (
          <div className="now">
            <div className="l">NOW · <span style={{ color: WHO[now.who].c }}>{WHO[now.who].l.toUpperCase()}</span></div>
            <div className="n">{now.name}</div>
            {now.note && <div className="muted sm">{now.note}</div>}
            {now.who === "engine" ? <EngineNow s={now} onMarkDone={markNow} busy={step.isPending} active={p.status === "active"} /> : <>
              {now.who === "pc" && /^edit/i.test(now.name) && <p className="muted sm" style={{ margin: "6px 0 0" }}>{p.rs_path
                ? "A headless Claude edit is offered on Home (or start it in the Reel Studio card below). When the edit is done, proofs start by themselves."
                : "Link the Reel Studio project folder below to let Claude edit it on the PC."}</p>}
              {draftBefore && isApproval(now) && <button className="btn block" style={{ marginTop: 12 }} onClick={() => setReading(draftBefore)}>Read the draft: {draftBefore.name}</button>}
              <button className={`btn block ${now.who === "you" ? "pri" : ""}`} style={{ marginTop: 12 }} disabled={step.isPending} onClick={markNow}>
                {isApproval(now) ? `Approve: ${now.name}` : now.who === "you" ? `Done: ${now.name}` : "Mark done manually"}</button>
            </>}
          </div>
        ) : <div className="now"><div className="n">✓ All steps done</div></div>}
      </div>

      <div className="card">
        <div className="row wrap" style={{ marginBottom: 6 }}><b className="grow">Steps</b>
          <div className="legend">{(Object.keys(WHO) as Who[]).map((k) => <span key={k}><i style={{ background: WHO[k].c }} />{WHO[k].l}</span>)}</div></div>
        <div className="tl">
          {p.steps.map((s) => (
            <div key={s.id} className={`st is-${s.state}`}>
              <span className="sd" style={{ borderColor: WHO[s.who].c, background: s.state === "done" ? WHO[s.who].c : undefined }}>{STATE_ICON[s.state]}</span>
              <div className="grow"><b>{s.name}</b><small style={{ color: WHO[s.who].c }}>{WHO[s.who].l}<RunChip s={s} />{s.note ? <span className="muted"> · {s.note}</span> : null}</small></div>
              {s.draft && <button className="btn sm open" onClick={() => setReading(s)}>Open</button>}
            </div>
          ))}
        </div>
      </div>

      {p.steps.some((s) => s.who === "pc") && <StudioPanel key={p.id} p={p} />}
      {now && isApproval(now) && <ApproveSheet key={now.id} s={now} open={approving} onClose={() => setApproving(false)} busy={step.isPending}
        draft={draftBefore} onApprove={(note) => step.mutate({ id: now.id, note })} />}
      {reading && <DraftSheet s={p.steps.find((x) => x.id === reading.id) ?? reading} open onClose={() => setReading(null)} />}
    </div>
  );
}

export default function Projects() {
  const { id } = useParams();
  const desktop = useIsDesktop();
  const nav = useNavigate();
  const [filter, setFilter] = useState<Filter>("active");
  const [client, setClient] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const projects = useQuery<Project[]>({ queryKey: ["projects"], queryFn: () => api("/agency/projects") });
  const clients = useQuery<Client[]>({ queryKey: ["clients"], queryFn: () => api("/agency/clients") });
  const list = projects.data ?? [];
  const byId = id ? list.find((x) => x.id === Number(id)) : undefined;

  if (id && !desktop) {
    const sel = byId;
    if (projects.isLoading) return <div className="muted">Loading…</div>;
    return sel ? <Detail p={sel} /> : <Empty title="Project not found"><button className="btn sm" style={{ marginTop: 10 }} onClick={() => nav("/projects")}>All projects</button></Empty>;
  }

  const waiting = (x: Project) => x.status === "active" && x.steps.some((s) => s.state === "now" && (s.who === "you"
    || (s.who === "engine" && (!autoStep(s) || s.run?.status === "failed" || s.run?.status === "cancelled"))));
  const shown = list.filter((x) => (client ? x.client_id === client : true)).filter((x) =>
    filter === "active" ? x.status === "active" : filter === "you" ? waiting(x) : filter === "done" ? x.status === "done" : true)
    .sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
  const counts = { active: list.filter((x) => x.status === "active").length, you: list.filter(waiting).length };
  const sel = byId ?? (desktop ? shown[0] ?? list[0] : undefined);

  const listCol = (
    <div>
      <div className="row" style={{ marginBottom: 10, gap: 8 }}>
        <button className={`btn sm ${filter === "clients" ? "pri" : ""}`} onClick={() => setFilter(filter === "clients" ? "active" : "clients")}>
          <Icon name="user" /> Clients {clients.data?.length ? clients.data.length : ""}</button>
        <span className="grow" />
        <Link className="btn sm" to="/sell">+ New order</Link>
      </div>
      {filter !== "clients" && <div className="seg" style={{ marginBottom: 12 }}>
        <button className={filter === "active" ? "on" : ""} onClick={() => setFilter("active")}>Active {counts.active || ""}</button>
        <button className={filter === "you" ? "on" : ""} onClick={() => setFilter("you")}>For you {counts.you || ""}</button>
        <button className={filter === "done" ? "on" : ""} onClick={() => setFilter("done")}>Done</button>
      </div>}
      {client && filter !== "clients" && (
        <div className="row" style={{ marginBottom: 10 }}><span className="pill lime">{clients.data?.find((c) => c.id === client)?.name}</span>
          <button className="btn sm ghost" onClick={() => setClient(null)}>Clear filter</button></div>
      )}
      {filter === "clients" ? (
        <>
          <div className="list">
            {(clients.data ?? []).map((c) => (
              <button key={c.id} className="item" onClick={() => { setClient(c.id); setFilter("active"); }}>
                <div className="ico">{c.name.slice(0, 1)}</div>
                <div className="grow"><span className="t ellipsis">{c.name}</span><span className="s ellipsis">{[c.industry, c.location].filter(Boolean).join(" · ") || "—"}</span></div>
                <span className="pill">{c.active_projects} active</span>
              </button>
            ))}
            {!clients.data?.length && <div className="item"><span className="muted sm">No clients yet.</span></div>}
          </div>
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => setAdding(true)}>+ Add client</button>
        </>
      ) : shown.length ? (
        <div className="list">{shown.map((x) => <ProjectRow key={x.id} x={x} on={!!sel && sel.id === x.id && desktop} />)}</div>
      ) : (
        <Empty title={filter === "you" ? "Nothing waiting on you" : filter === "done" ? "No finished projects yet" : "No active projects"}>
          {filter === "active" && <>Add a client, then sell a package or single jobs.
            <div className="row" style={{ justifyContent: "center", marginTop: 12 }}>
              <button className="btn sm" onClick={() => setAdding(true)}>+ Client</button><Link className="btn sm pri" to="/sell">Sell</Link></div></>}
        </Empty>
      )}
    </div>
  );

  return (
    <>
      {desktop ? (
        <div className="cols list-detail">
          <div>{listCol}</div>
          <div>{sel ? <Detail p={sel} /> : <Empty title="Pick a project" />}</div>
        </div>
      ) : listCol}
      <AddClient open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
