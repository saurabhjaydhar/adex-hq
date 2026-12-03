import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Job, type Project, type Worker } from "../api";
import { useHq } from "../App";

export interface JobsResp { jobs: Job[]; workers: Worker[]; kinds: Record<string, string> }
export const useJobs = () => useQuery<JobsResp>({ queryKey: ["jobs"], queryFn: () => api("/agency/jobs"), refetchInterval: 4000 });

const ST: Record<string, string> = { queued: "", running: "warn", done: "ok", failed: "bad", cancelled: "" };
const SHORT: Record<string, string> = {
  precheck: "Precheck", proofs: "Proofs", render_draft: "Draft render", render_final: "Final render", review_pack: "Review pack",
};

export function JobRow({ j }: { j: Job }) {
  const qc = useQueryClient();
  const { toast } = useHq();
  const cancel = useMutation({ mutationFn: () => api(`/agency/jobs/${j.id}`, {}), onSuccess: () => { qc.invalidateQueries({ queryKey: ["jobs"] }); toast("Job cancelled"); }, onError: (e: Error) => toast(e.message) });
  const r = j.result || {};
  return (
    <div className="job">
      <div className="row">
        <b className="grow">{SHORT[j.kind] ?? j.label}</b>
        <span className={`pill ${ST[j.status]}`}>{j.status === "running" ? `${j.progress}%` : j.status}</span>
        {j.status === "queued" && <button className="btn sm" onClick={() => cancel.mutate()}>Cancel</button>}
      </div>
      {(j.status === "running" || j.status === "queued") && <div className="pbar" style={{ marginTop: 8 }}><i style={{ width: `${Math.max(0, Math.min(100, j.progress || 0))}%` }} /></div>}
      {j.message && j.message !== "done" && <span className="msg">{j.message}</span>}
      {(r.sheet || r.video || r.draft || r.precheck || r.pack) && (
        <div className="links">
          {r.sheet && <a href={r.sheet} target="_blank" rel="noopener" style={{ width: "100%" }}><img src={r.sheet} alt="proof sheet" className="thumb" loading="lazy" /></a>}
          {r.video && <a className="btn sm pri" href={r.video} target="_blank" rel="noopener">▶ Final {r.version}</a>}
          {r.draft && <a className="btn sm" href={r.draft} target="_blank" rel="noopener">▶ Draft</a>}
          {r.precheck && <a className="btn sm" href={r.precheck} target="_blank" rel="noopener">Precheck report</a>}
          {r.pack && <span className="muted xs">Pack: {r.pack}</span>}
        </div>
      )}
    </div>
  );
}

export function StudioPanel({ p }: { p: Project }) {
  const { toast, mod, ask } = useHq();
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
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["jobs"] }); toast("Sent to the PC"); },
    onError: (e: Error) => toast(e.message),
  });
  if (!mod("rs")) return null;
  const mine = (j.data?.jobs ?? []).filter((x) => x.project_id === p.id);
  const online = j.data?.workers?.some((w) => w.online);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 4 }}>
        <b className="grow">Reel Studio on the PC</b>
        <span className={`pill ${online ? "ok" : ""}`}>{online ? "PC online" : "PC offline"}</span>
      </div>
      {!online && <p className="muted xs" style={{ margin: "2px 0 0" }}>Jobs wait until the Studio Worker runs on the PC.</p>}
      <label className="lbl">Project folder (inside C:\content-creation)</label>
      <div className="row">
        <input className="inp" value={path} onChange={(e) => setPath(e.target.value)} placeholder="creator/adex/projects/2026-12-03_name" />
        <button className="btn" disabled={link.isPending || path === (p.rs_path || "")} onClick={() => link.mutate()}>Link</button>
      </div>
      {p.rs_path ? (
        <div className="jobbtns">
          {Object.keys(j.data?.kinds ?? {}).map((k) => (
            <button key={k} className={`btn ${k === "proofs" ? "pri" : ""}`} disabled={queue.isPending}
              onClick={async () => (k !== "render_final" || (await ask({ title: "Start the final render?", body: "Takes a while on the PC and writes a new versions/vN. Did the proofs look clean?", ok: "Start render" }))) && queue.mutate(k)}>{SHORT[k] ?? k}</button>
          ))}
        </div>
      ) : <p className="muted sm" style={{ marginBottom: 0 }}>Link the folder to send jobs to the PC. When “Edit on PC” is marked done, proofs start by themselves; approving the proofs starts the final render, then the review pack.</p>}
      {mine.length > 0 && <div style={{ marginTop: 8 }}>{mine.map((x) => <JobRow key={x.id} j={x} />)}</div>}
    </div>
  );
}
