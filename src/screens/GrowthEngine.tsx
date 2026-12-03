import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { GE_ADS, GE_DAYS, GE_PRODUCTS } from "../mock";
import { useHq } from "../App";

const STAGE_NAMES = ["Brief", "Market", "Funnel", "Ads", "Landing", "Leads"];
const AD_STATE: Record<string, string> = { scaling: "lime", live: "ok", pausing: "warn" };

export default function GrowthEngine() {
  const { toast } = useHq();
  const [cur, setCur] = useState("creator-pulse");
  const p = GE_PRODUCTS.find((x) => x.slug === cur)!;
  const totLeads = GE_DAYS.reduce((a, d) => a + d.leads, 0), totSpend = GE_DAYS.reduce((a, d) => a + d.spend, 0);
  return (
    <div className="split" style={{ gridTemplateColumns: "250px minmax(0,1fr)" }}>
      <div className="card" style={{ padding: 8 }}>
        <div className="ch" style={{ padding: "6px 8px 0" }}>PRODUCTS<button className="btn r" onClick={() => toast("New product form")}>+ New</button></div>
        {GE_PRODUCTS.map((x) => (
          <div key={x.slug} className={`prod ${x.slug === cur ? "on" : ""}`} onClick={() => setCur(x.slug)}>
            <b>{x.name}</b>
            {x.live ? <span className="pill lime">live</span> : <div className="dots">{x.stages.map((s, i) => <i key={i} className={s} />)}</div>}
          </div>
        ))}
        <p className="muted sm" style={{ padding: "10px 8px 0", margin: 0 }}>Add a link + docs → 6 stages run by themselves (~25 min).</p>
      </div>

      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 20 }}>{p.name}</h2>
          {p.live && <span className="pill lime">3 campaigns live · day 14 of test</span>}
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={() => toast("Opens the landing page")}>Landing ↗</button>
          <button className="btn" onClick={() => toast("Opens the full report")}>Report ↗</button>
        </div>

        <div className="stages">
          {STAGE_NAMES.map((s, i) => (
            <div className="stg" key={s} style={p.stages[i] !== "done" ? { opacity: 0.55 } : undefined}>
              <small>0{i + 1}</small><b>{s}</b><span className={`pill ${p.stages[i] === "done" ? "ok" : p.stages[i] === "running" ? "warn" : ""}`}>{p.stages[i]}</span>
            </div>
          ))}
        </div>

        <div className="grid g4">
          <div className="card kpi"><b>{totLeads}</b><small>Leads · 14 days</small></div>
          <div className="card kpi"><b>₹{Math.round(totSpend / totLeads)}</b><small>Cost per lead · target ₹150</small></div>
          <div className="card kpi"><b>11</b><small>Calls booked → 4 paid</small></div>
          <div className="card kpi"><b>₹{(totSpend / 4).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</b><small>CAC · break-even ₹9,325</small></div>
        </div>

        <div className="card" style={{ marginTop: 12 }}>
          <div className="ch">SPEND VS LEADS<span className="r muted sm">bars = ₹ spend · line = leads</span></div>
          <div style={{ height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={GE_DAYS} margin={{ top: 6, right: 6, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#25252b" vertical={false} />
                <XAxis dataKey="day" tick={{ fill: "#8b8b96", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="s" tick={{ fill: "#8b8b96", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="l" orientation="right" tick={{ fill: "#8b8b96", fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: "#1b1b20", border: "1px solid #25252b", borderRadius: 10 }} labelStyle={{ color: "#ececf0" }} />
                <Bar yAxisId="s" dataKey="spend" name="Spend ₹" fill="#3a3a44" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Line yAxisId="l" dataKey="leads" name="Leads" stroke="#d7f25c" strokeWidth={2.2} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="grid g2" style={{ marginTop: 12 }}>
          <div className="card">
            <div className="ch">ADS BY RESULT</div>
            <table className="t">
              <thead><tr><th>AD</th><th>HOOK</th><th className="num">LEADS</th><th className="num">CPL</th><th /></tr></thead>
              <tbody>
                {GE_ADS.map((a) => (
                  <tr key={a.id}>
                    <td><b>{a.id}</b><div className="muted sm">{a.angle}</div></td>
                    <td>{a.hook}</td>
                    <td className="num">{a.leads}</td>
                    <td className="num" style={{ color: a.cpl > 300 ? "var(--red)" : a.cpl < 120 ? "var(--grn)" : undefined }}>₹{a.cpl}</td>
                    <td><span className={`pill ${AD_STATE[a.state]}`}>{a.state}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card">
            <div className="ch">OPTIMISER · TODAY 09:00</div>
            <div className="rule"><span>⚡ Paused A4-2 (2.3× target CPL)</span><span className="pill ok">done</span></div>
            <div className="rule"><span>₹ Raise A2 ad set ₹400 → ₹480/day</span><span className="pill warn">12:41 left</span></div>
            <div className="rule"><span>₹ Pause A1-3 static</span><span className="pill warn">6:42 left</span></div>
            <div className="rule"><span>✎ New hook variants for A2 (winning angle) → Reel Studio brief</span><span className="pill">queued</span></div>
            <p className="muted sm" style={{ margin: "10px 0 0" }}>Leads: 9 today · 3 hot · WhatsApp first reply median 38 s · next: weekly learnings Sunday.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
