import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Job, type Project, type Worker } from "../api";
import { useHq } from "../App";
import { Sheet } from "../ui";

export interface JobsResp { jobs: Job[]; workers: Worker[]; kinds: Record<string, string> }
export const useJobs = () => useQuery<JobsResp>({ queryKey: ["jobs"], queryFn: () => api("/agency/jobs"), refetchInterval: 4000 });

const ST: Record<string, string> = { queued: "", running: "warn", done: "ok", failed: "bad", cancelled: "" };
const SHORT: Record<string, string> = {
  precheck: "Precheck", proofs: "Proofs", render_draft: "Draft render", render_final: "Final render", review_pack: "Review pack",
  edit_session: "Headless edit (Claude)",
};

export function JobRow({ j }: { j: Job }) {
  const qc = useQueryClient();
  const { toast } = useHq();
  const { ask } = useHq();
  const cancel = useMutation({ mutationFn: () => api(`/agency/jobs/${j.id}`, {}), onSuccess: () => { qc.invalidateQueries({ queryKey: ["jobs"] }); toast("Job cancelled"); }, onError: (e: Error) => toast(e.message) });
  const r = j.result || {};
  return (
    <div className="job">
      <div className="row">
        <b className="grow">{SHORT[j.kind] ?? j.label}</b>
        <span className={`pill ${ST[j.status]}`}>{j.status === "running" ? `${j.progress}%` : j.status}</span>
        {(j.status === "queued" || j.status === "running") && <button className="btn sm" disabled={cancel.isPending}
          onClick={async () => (j.status === "queued" || (await ask({ title: "Stop this PC job?", body: `${SHORT[j.kind] ?? j.label} stops on the PC within ~10 s.`, ok: "Stop job", danger: true }))) && cancel.mutate()}>{j.status === "running" ? "Stop" : "Cancel"}</button>}
      </div>
      {(j.status === "running" || j.status === "queued") && <div className="pbar" style={{ marginTop: 8 }}><i style={{ width: `${Math.max(0, Math.min(100, j.progress || 0))}%` }} /></div>}
      {j.message && j.message !== "done" && <span className="msg">{j.message}</span>}
      {(r.sheet || r.video || r.draft || r.precheck || r.pack || r.summary) && (
        <div className="links">
          {r.sheet && <a href={r.sheet} target="_blank" rel="noopener" style={{ width: "100%" }}><img src={r.sheet} alt="proof sheet" className="thumb" loading="lazy" /></a>}
          {r.video && <a className="btn sm pri" href={r.video} target="_blank" rel="noopener">▶ Final {r.version}</a>}
          {r.draft && <a className="btn sm" href={r.draft} target="_blank" rel="noopener">▶ Draft</a>}
          {r.precheck && <a className="btn sm" href={r.precheck} target="_blank" rel="noopener">Precheck report</a>}
          {r.summary && <a className="btn sm" href={r.summary} target="_blank" rel="noopener">Session summary</a>}
          {r.hq_session_notes && <a className="btn sm" href={r.hq_session_notes} target="_blank" rel="noopener">Assumptions</a>}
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
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState("");
  const edit = useMutation({
    mutationFn: () => api(`/agency/projects/${p.id}/edit`, { notes: notes.trim() }),
    onSuccess: () => { setEditing(false); setNotes(""); qc.invalidateQueries({ queryKey: ["jobs"] }); toast("Headless edit sent to the PC"); },
    onError: (e: Error) => toast(e.message),
  });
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
          {p.steps.some((s) => s.who === "pc" && /^edit/i.test(s.name)) &&
            <button className="btn pri" style={{ gridColumn: "1 / -1" }} disabled={edit.isPending} onClick={() => setEditing(true)}>✦ Edit with Claude (headless)</button>}
          {Object.keys(j.data?.kinds ?? {}).filter((k) => k !== "edit_session").map((k) => (
            <button key={k} className="btn" disabled={queue.isPending}
              onClick={async () => (k !== "render_final" || (await ask({ title: "Start the final render?", body: "Takes a while on the PC and writes a new versions/vN. Did the proofs look clean?", ok: "Start render" }))) && queue.mutate(k)}>{SHORT[k] ?? k}</button>
          ))}
        </div>
      ) : <p className="muted sm" style={{ marginBottom: 0 }}>Link the folder to send jobs to the PC. When “Edit on PC” starts, HQ offers a headless Claude edit (up to a draft); when the edit is done, proofs start by themselves; approving the proofs starts the final render, then the review pack.</p>}
      {mine.length > 0 && <div style={{ marginTop: 8 }}>{mine.map((x) => <JobRow key={x.id} j={x} />)}</div>}
      <Sheet open={editing} onClose={() => setEditing(false)} title="Headless edit on the PC">
        <p className="muted sm" style={{ marginTop: 0 }}>Claude Code edits the footage in <b>raw/</b> with the Reel Studio pipeline up to a <b>draft render</b>. No final render, no posting, no paid generation — assumptions are written to review/hq_session_notes.md. Takes 30–120 min; the proofs come to you after.</p>
        <textarea className="inp" placeholder="Notes for the edit (optional): hook, length, style, music…" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button className="btn pri block" style={{ marginTop: 12 }} disabled={edit.isPending} onClick={() => edit.mutate()}>Start headless edit</button>
      </Sheet>
    </div>
  );
}
