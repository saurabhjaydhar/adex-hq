import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Job, type Project, type Worker } from "../api";
import { useHq } from "../App";

export interface JobsResp { jobs: Job[]; workers: Worker[]; kinds: Record<string, string> }
export const useJobs = () => useQuery<JobsResp>({ queryKey: ["jobs"], queryFn: () => api("/agency/jobs"), refetchInterval: 4000 });

const ST: Record<string, string> = { queued: "", running: "warn", done: "ok", failed: "bad", cancelled: "" };

export function WorkerKpi() {
  const j = useJobs();
  const w = j.data?.workers?.[0];
  const q = j.data?.jobs.filter((x) => x.status === "queued" || x.status === "running").length ?? 0;
  return (
    <div className="card kpi">
      <b style={{ color: w?.online ? "var(--grn)" : "var(--mut)" }}>{w ? (w.online ? "PC online" : "PC offline") : "No worker"}</b>
      <small>Studio Worker · {q} job{q === 1 ? "" : "s"} queued / running</small>
    </div>
  );
}

export function JobRow({ j }: { j: Job }) {
  const qc = useQueryClient();
  const cancel = useMutation({ mutationFn: () => api(`/agency/jobs/${j.id}`, {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs"] }) });
  const r = j.result || {};
  return (
    <div className="job">
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <b style={{ flex: 1 }}>{j.label}</b>
        <span className={`pill ${ST[j.status]}`}>{j.status}</span>
        {j.status === "queued" && <button className="btn sm2" onClick={() => cancel.mutate()}>Cancel</button>}
      </div>
      {(j.status === "running" || j.status === "queued") && <div className="pbar"><i style={{ width: `${j.progress}%` }} /></div>}
      {j.message && <small className="muted">{j.message}</small>}
      <div className="links">
        {r.sheet && <a href={r.sheet} target="_blank" rel="noopener"><img src={r.sheet} alt="proof sheet" className="thumb" /></a>}
        {r.video && <a className="btn sm2" href={r.video} target="_blank" rel="noopener">▶ Final {r.version}</a>}
        {r.draft && <a className="btn sm2" href={r.draft} target="_blank" rel="noopener">▶ Draft</a>}
        {r.precheck && <a className="btn sm2" href={r.precheck} target="_blank" rel="noopener">precheck.json</a>}
        {r.pack && <span className="muted sm">pack: {r.pack}</span>}
      </div>
    </div>
  );
}

export function StudioPanel({ p }: { p: Project }) {
  const { toast, mod } = useHq();
  const qc = useQueryClient();
  const j = useJobs();
  const [path, setPath] = useState(p.rs_path || "");
  const link = useMutation({
    mutationFn: () => api(`/agency/projects/${p.id}/link`, { rs_path: path }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["projects"] }); toast("Reel Studio folder linked"); },
    onError: (e: Error) => toast(e.message),
  });
  const queue = useMutation({
    mutationFn: (kind: string) => api(`/agency/projects/${p.id}/jobs`, { kind }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["jobs"] }); toast("Queued for the PC"); },
    onError: (e: Error) => toast(e.message),
  });
  if (!mod("rs")) return null;
  const mine = (j.data?.jobs ?? []).filter((x) => x.project_id === p.id);
  const online = j.data?.workers?.some((w) => w.online);
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="ch">REEL STUDIO ON THE PC<span className="r"><span className={`pill ${online ? "ok" : ""}`}>{online ? "PC online" : "PC offline — jobs wait"}</span></span></div>
      <label className="lbl">Project folder (inside C:\content-creation)</label>
      <div style={{ display: "flex", gap: 8 }}>
        <input className="inp" value={path} onChange={(e) => setPath(e.target.value)} placeholder="creator/adex/projects/2026-12-03_smile-dental-whitening" />
        <button className="btn" disabled={link.isPending || path === (p.rs_path || "")} onClick={() => link.mutate()}>Link</button>
      </div>
      {p.rs_path ? (
        <div className="jobbtns">
          {Object.entries(j.data?.kinds ?? {}).map(([k, l]) => (
            <button key={k} className={`btn ${k === "proofs" ? "pri" : ""}`} disabled={queue.isPending}
              onClick={() => (k !== "render_final" || confirm("Final render takes a while on the PC. Proofs looked clean?")) && queue.mutate(k)}>{l}</button>
          ))}
        </div>
      ) : <p className="muted sm">Link the Reel Studio folder to send jobs to the PC. When "Edit on PC" is marked done, proofs are queued by themselves; approving the proofs queues the final render, then the review pack.</p>}
      {mine.length > 0 && <div style={{ marginTop: 10 }}>{mine.map((x) => <JobRow key={x.id} j={x} />)}</div>}
    </div>
  );
}
