import { useState } from "react";
import type { Mode } from "../mock";
import { useHq } from "../App";

const MODES: { k: Mode; l: string }[] = [{ k: "manual", l: "Manual" }, { k: "assist", l: "Assist" }, { k: "autopilot", l: "Autopilot" }];
const MODE_HELP: Record<Mode, string> = {
  manual: "Runs only when you start it.",
  assist: "Prepares everything, waits for your tap.",
  autopilot: "Acts by itself inside the limits. You watch and step in.",
};

export default function Autopilot() {
  const { mods, setMode, setPaused, stopped, toast } = useHq();
  const [win, setWin] = useState(15);
  return (
    <>
      <div className="grid g3">
        <div className="card">
          <div className="ch">GLOBAL SAFETY</div>
          <div className="rule"><span>Cancel window for money actions</span>
            <select value={win} onChange={(e) => setWin(+e.target.value)} className="btn">{[5, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select></div>
          <div className="rule"><span>Auto-pause if spend jumps 50 % in 1 h</span><span className="pill ok">on</span></div>
          <div className="rule"><span>Auto-pause after 3 errors in a row</span><span className="pill ok">on</span></div>
          <div className="rule"><span>Second-model review before anything public</span><span className="pill ok">on</span></div>
        </div>
        <div className="card">
          <div className="ch">ALERTS TO YOUR PHONE</div>
          <div className="rule"><span>Needs you (approval, question)</span><span className="pill lime">push + Telegram</span></div>
          <div className="rule"><span>Spend at 80 % of a cap</span><span className="pill lime">push</span></div>
          <div className="rule"><span>Something failed / auto-paused</span><span className="pill lime">push + Telegram</span></div>
          <div className="rule"><span>Normal actions</span><span className="pill">feed only</span></div>
        </div>
        <div className="card">
          <div className="ch">ALWAYS YOUR WORDS</div>
          <p className="sm" style={{ margin: 0 }}>No mode can skip these:</p>
          <ul className="sm" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
            <li>First launch of any ad campaign</li><li>Raising a spend cap, new payment method</li>
            <li>Adex script + storyboard approval</li><li>Anything sent in a client's name (client's OK)</li>
            <li>TraderMindX: never real orders</li>
          </ul>
        </div>
      </div>

      {mods.map((m) => (
        <div className="card" key={m.id} style={{ marginTop: 12, borderLeft: `3px solid ${m.color}`, opacity: m.paused || stopped ? 0.75 : 1 }}>
          <div className="apm">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className={`hd ${m.health}`} /><b style={{ fontSize: 15 }}>{m.name}</b><span className="pill">{m.where}</span>
              </div>
              <div className="seg" style={{ marginTop: 10 }}>
                {MODES.map((x) => (
                  <button key={x.k} className={`${m.mode === x.k ? "on" : ""} ${x.k}`}
                    onClick={() => { setMode(m.id, x.k); toast(`${m.name}: ${x.l}`); }}>{x.l}</button>
                ))}
              </div>
              <p className="muted sm" style={{ margin: "8px 0 0" }}>{MODE_HELP[m.mode]}</p>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
                <button className={`sw ${m.paused ? "on" : ""}`} aria-label="pause module"
                  onClick={() => { setPaused(m.id, !m.paused); toast(m.paused ? `${m.name} resumed` : `${m.name} paused`); }} />
                <span className="sm">{m.paused ? "Paused" : "Running"}</span>
              </div>
            </div>
            <div><h4>DOES BY ITSELF</h4><ul className="a">{m.auto.map((a) => <li key={a}>{a}</li>)}</ul></div>
            <div><h4>ASKS YOU</h4><ul className="k">{m.ask.map((a) => <li key={a}>{a}</li>)}</ul></div>
            <div>
              {m.caps ? (
                <>
                  <h4>SPEND LIMITS (SET IN YOUR WORDS)</h4>
                  <div className="cap">
                    <label><span>Today</span><span>₹{m.caps.spentToday.toLocaleString("en-IN")} / ₹{m.caps.daily.toLocaleString("en-IN")}</span></label>
                    <div className="bar"><i style={{ width: `${(100 * m.caps.spentToday) / m.caps.daily}%` }} /></div>
                    <label><span>Lifetime</span><span>₹{m.caps.spentTotal.toLocaleString("en-IN")} / ₹{m.caps.lifetime.toLocaleString("en-IN")}</span></label>
                    <div className="bar"><i style={{ width: `${(100 * m.caps.spentTotal) / m.caps.lifetime}%` }} /></div>
                  </div>
                  <button className="btn" onClick={() => toast("Cap change needs your own words + confirm")}>Change cap…</button>
                </>
              ) : (
                <><h4>LAST 24 H</h4>{m.kpi.map((k) => <div key={k.label} className="sm" style={{ display: "flex", justifyContent: "space-between" }}><span className="muted">{k.label}</span><b>{k.value}</b></div>)}</>
              )}
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
