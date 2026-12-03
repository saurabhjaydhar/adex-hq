import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Mode } from "../api";
import { MODULE_INFO } from "../modules";
import { useHq } from "../App";
import { Sec } from "../ui";

const MODES: { k: Mode; l: string }[] = [{ k: "manual", l: "Manual" }, { k: "assist", l: "Assist" }, { k: "autopilot", l: "Autopilot" }];
const MODE_HELP: Record<Mode, string> = {
  manual: "Runs only when you start it.",
  assist: "Prepares everything; each action waits in Needs you for your tap.",
  autopilot: "Acts by itself inside the limits after the cancel window. You watch and step in.",
};

export default function Autopilot() {
  const { me, ap, toast, ask } = useHq();
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (b: Record<string, unknown>) => api("/autopilot", b),
    onSuccess: () => qc.invalidateQueries(),
    onError: (e: Error) => toast(e.message),
  });
  if (!ap) return <div className="muted">Loading…</div>;
  const setMode = async (id: string, name: string, k: Mode, l: string) => {
    if (k === "autopilot" && !(await ask({ title: `Put ${name} on Autopilot?`, body: `It will act by itself ${ap.cancel_window_min} minutes after each action is queued, unless you cancel. Money actions still notify you.`, ok: "Turn on Autopilot" }))) return;
    set.mutate({ module: id, mode: k }, { onSuccess: () => toast(`${name}: ${l}`) });
  };
  return (
    <>
      <div className="card">
        {ap.stopped && <span className="pill bad" style={{ marginBottom: 8 }}>stopped</span>}
        <div className="row">
          <div className="grow"><b style={{ fontSize: 16 }}>{ap.stopped ? "Everything is stopped" : "Autopilot is running"}</b>
            <div className="muted sm">{ap.stopped ? "No action or PC job runs until you resume." : "Stop all pauses every module and PC job at once."}</div></div>
        </div>
        <button className={`btn block ${ap.stopped ? "pri" : "dan"}`} style={{ marginTop: 12 }}
          onClick={async () => (ap.stopped || (await ask({ title: "Stop everything?", body: "Every module and PC job stops until you resume.", ok: "■ Stop all", danger: true })))
            && set.mutate({ stopped: !ap.stopped }, { onSuccess: () => toast(ap.stopped ? "Resumed" : "Everything stopped") })}>
          {ap.stopped ? "▶ Resume everything" : "■ Stop all"}</button>
        <label className="lbl">Cancel window (time to stop an automatic action)</label>
        <select className="inp" value={ap.cancel_window_min} onChange={(e) => set.mutate({ cancel_window_min: +e.target.value }, { onSuccess: () => toast(`Cancel window: ${e.target.value} min`) })}>
          {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>
        <details className="more" style={{ marginTop: 8 }}>
          <summary>Always needs your own words</summary>
          <ul className="sm" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>First launch of any ad campaign</li><li>Raising a spend cap, new payment method</li><li>Money actions (approve with a note)</li>
            <li>Adex script + storyboard approval</li><li>Anything sent in a client's name (client's OK)</li><li>TraderMindX: never real orders</li>
          </ul>
        </details>
      </div>

      <Sec>Modules</Sec>
      <div className="apgrid">
        {me.modules.map((m) => {
          const st = ap.modules?.[m.id] ?? { mode: "assist" as Mode, paused: false };
          const info = MODULE_INFO[m.id];
          return (
            <div className="card apmod" key={m.id} style={{ marginBottom: 12, borderLeft: `3px solid ${m.color}` }}>
              <div className="head">
                <span className={`hd ${info?.ready ? "ok" : "warn"}`} /><b className="grow">{m.name}</b>
                <span className="pill">{m.loc}</span>{!!m.owner_only && <span className="pill">owner only</span>}
              </div>
              <div className="seg">
                {MODES.map((x) => (
                  <button key={x.k} className={`${st.mode === x.k ? "on" : ""} ${x.k}`}
                    onClick={() => st.mode !== x.k && setMode(m.id, m.name, x.k, x.l)}>{x.l}</button>
                ))}
              </div>
              <p className="muted sm" style={{ margin: "8px 0 0" }}>{MODE_HELP[st.mode]}</p>
              <div className="row" style={{ marginTop: 12 }}>
                <span className="grow sm"><b>{st.paused ? "Paused" : "Pause module"}</b>{st.paused && <span className="muted"> · tap to resume</span>}</span>
                <button className={`switch ${st.paused ? "on" : ""}`} role="switch" aria-checked={st.paused} aria-label={`Pause ${m.name}`} onClick={() => set.mutate({ module: m.id, paused: !st.paused }, { onSuccess: () => toast(st.paused ? `${m.name} resumed` : `${m.name} paused`) })} />
              </div>
              {info && (
                <details className="more">
                  <summary>What it does / asks</summary>
                  <ul className="a">{info.auto.map((a) => <li key={a}>{a}</li>)}</ul>
                  <ul className="k" style={{ marginTop: 8 }}>{info.ask.map((a) => <li key={a}>{a}</li>)}</ul>
                  <p className="muted xs">Plan: {m.plan} · {m.sellable ? "sellable later as its own membership" : "not for sale"}</p>
                </details>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
