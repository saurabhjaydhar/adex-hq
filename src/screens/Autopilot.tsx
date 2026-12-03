import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Mode } from "../api";
import { MODULE_INFO } from "../modules";
import { useHq } from "../App";

const MODES: { k: Mode; l: string }[] = [{ k: "manual", l: "Manual" }, { k: "assist", l: "Assist" }, { k: "autopilot", l: "Autopilot" }];
const MODE_HELP: Record<Mode, string> = {
  manual: "Runs only when you start it.",
  assist: "Prepares everything; actions wait in 'Needs you' for your tap.",
  autopilot: "Acts by itself inside the limits after the cancel window. You watch and step in.",
};

export default function Autopilot() {
  const { me, ap, toast } = useHq();
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (b: Record<string, unknown>) => api("/autopilot", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["autopilot"] }),
    onError: (e: Error) => toast(e.message),
  });
  if (!ap) return <div className="muted">Loading…</div>;
  return (
    <>
      <div className="grid g3">
        <div className="card">
          <div className="ch">GLOBAL SAFETY</div>
          <div className="rule"><span>Cancel window for actions</span>
            <select className="btn" value={ap.cancel_window_min} onChange={(e) => set.mutate({ cancel_window_min: +e.target.value })}>
              {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select></div>
          <div className="rule"><span>Stop all</span><span className={`pill ${ap.stopped ? "bad" : "ok"}`}>{ap.stopped ? "stopped" : "running"}</span></div>
          <div className="rule"><span>Money actions need your words to approve</span><span className="pill ok">on</span></div>
          <div className="rule"><span>Real ad spend</span><span className="pill">not connected yet</span></div>
        </div>
        <div className="card">
          <div className="ch">HOW ACTIONS FLOW</div>
          <p className="sm" style={{ margin: 0 }}><b>Assist / Manual:</b> every action lands in <i>Needs you</i>.<br />
            <b>Autopilot:</b> action waits {ap.cancel_window_min} min in <i>About to run</i>, then runs unless you cancel, pause the module or press Stop all.</p>
        </div>
        <div className="card">
          <div className="ch">ALWAYS YOUR WORDS</div>
          <ul className="sm" style={{ margin: 0, paddingLeft: 18 }}>
            <li>First launch of any ad campaign</li><li>Raising a spend cap, new payment method</li>
            <li>Adex script + storyboard approval</li><li>Anything sent in a client's name (client's OK)</li><li>TraderMindX: never real orders</li>
          </ul>
        </div>
      </div>

      {me.modules.map((m) => {
        const st = ap.modules?.[m.id] ?? { mode: "assist" as Mode, paused: false };
        const info = MODULE_INFO[m.id];
        return (
          <div className="card" key={m.id} style={{ marginTop: 12, borderLeft: `3px solid ${m.color}`, opacity: st.paused || ap.stopped ? 0.75 : 1 }}>
            <div className="apm">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={`hd ${info?.ready ? "ok" : "warn"}`} /><b style={{ fontSize: 15 }}>{m.name}</b><span className="pill">{m.loc}</span>
                  {!!m.owner_only && <span className="pill">owner only</span>}
                </div>
                <div className="seg" style={{ marginTop: 10 }}>
                  {MODES.map((x) => (
                    <button key={x.k} className={`${st.mode === x.k ? "on" : ""} ${x.k}`}
                      onClick={() => set.mutate({ module: m.id, mode: x.k }, { onSuccess: () => toast(`${m.name}: ${x.l}`) })}>{x.l}</button>
                  ))}
                </div>
                <p className="muted sm" style={{ margin: "8px 0 0" }}>{MODE_HELP[st.mode]}</p>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
                  <button className={`sw ${st.paused ? "on" : ""}`} aria-label="pause module" onClick={() => set.mutate({ module: m.id, paused: !st.paused })} />
                  <span className="sm">{st.paused ? "Paused" : "Running"}</span>
                </div>
              </div>
              <div><h4>DOES BY ITSELF</h4><ul className="a">{info?.auto.map((a) => <li key={a}>{a}</li>)}</ul></div>
              <div><h4>ASKS YOU</h4><ul className="k">{info?.ask.map((a) => <li key={a}>{a}</li>)}</ul></div>
              <div><h4>PLAN</h4><p className="sm" style={{ margin: 0 }}>{m.plan} · {m.status}</p>
                <p className="muted sm">{m.sellable ? "Sellable later as its own membership" : "Not for sale"}</p></div>
            </div>
          </div>
        );
      })}
    </>
  );
}
