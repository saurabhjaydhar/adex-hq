import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Area, AreaChart, ResponsiveContainer } from "recharts";
import { FEED, NEEDS, PENDING, type Pending } from "../mock";
import { modById, useHq } from "../App";

const KIND_ICON = { done: "✓", auto: "⚡", alert: "!", blocked: "✋" } as const;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function Countdown({ p, frozen, onCancel, cancelled }: { p: Pending; frozen: boolean; onCancel: () => void; cancelled: boolean }) {
  const [left, setLeft] = useState(p.runsInSec);
  useEffect(() => {
    if (frozen || cancelled) return;
    const t = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => window.clearInterval(t);
  }, [frozen, cancelled]);
  const { mods } = useHq();
  const m = modById(mods, p.mod);
  const total = 900, frac = Math.min(1, left / total), C = 2 * Math.PI * 14;
  return (
    <div className={`pend ${cancelled ? "cancelled" : ""}`}>
      <svg className="ring" viewBox="0 0 34 34">
        <circle cx="17" cy="17" r="14" fill="none" stroke="var(--s3)" strokeWidth="3" />
        <circle cx="17" cy="17" r="14" fill="none" stroke={m.color} strokeWidth="3" strokeDasharray={C}
          strokeDashoffset={C * (1 - frac)} transform="rotate(-90 17 17)" strokeLinecap="round" />
      </svg>
      <div>
        <b>{p.money && <span className="pill warn" style={{ marginRight: 6 }}>₹</span>}{p.title}</b>
        <small><span className="tag" style={{ background: m.color, marginRight: 6 }}>{m.short}</span>{p.detail}</small>
      </div>
      <span className="cd">{cancelled ? "—" : frozen ? "held" : fmt(left)}</span>
      {cancelled ? <span className="pill">cancelled</span> : <button className="btn dan" onClick={onCancel}>✕ Cancel</button>}
    </div>
  );
}

export default function Tower() {
  const { mods, stopped, toast } = useHq();
  const [cancelled, setCancelled] = useState<string[]>([]);
  const ge = modById(mods, "ge");
  const caps = ge.caps!;
  return (
    <>
      <div className="grid g4">
        <div className="card kpi"><b>₹{caps.spentToday.toLocaleString("en-IN")}</b><small>Ad spend today · cap ₹{caps.daily.toLocaleString("en-IN")}</small>
          <div className="bar"><i className={caps.spentToday / caps.daily > 0.75 ? "hi" : ""} style={{ width: `${(100 * caps.spentToday) / caps.daily}%` }} /></div></div>
        <div className="card kpi"><b>9</b><small>New leads today · 3 hot</small><div className="bar"><i style={{ width: "60%" }} /></div></div>
        <div className="card kpi"><b>12</b><small>Ads live · 2 paused by optimiser</small><div className="bar"><i style={{ width: "70%" }} /></div></div>
        <div className="card kpi"><b>2</b><small>Things waiting on you</small><div className="bar"><i className="hi" style={{ width: "30%" }} /></div></div>
      </div>

      <div className="split" style={{ marginTop: 16 }}>
        <div>
          <div className="card">
            <div className="ch">NEEDS YOU <span className="pill lime">{NEEDS.length}</span><span className="r muted sm">only things autopilot may not do</span></div>
            {NEEDS.map((n) => {
              const m = modById(mods, n.mod);
              return (
                <div className="need" key={n.id}>
                  <span className="tag" style={{ background: m.color }}>{m.short}</span>
                  <div><b>{n.title}</b><small>{n.detail}</small></div>
                  <button className="btn pri" onClick={() => toast(`Opens ${m.name}`)}>{n.cta}</button>
                </div>
              );
            })}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="ch">ABOUT TO RUN <span className="pill warn">cancel window 15 min</span><span className="r muted sm">{stopped ? "held: autopilot stopped" : "runs by itself unless you cancel"}</span></div>
            {PENDING.map((p) => (
              <Countdown key={p.id} p={p} frozen={stopped} cancelled={cancelled.includes(p.id)}
                onCancel={() => { setCancelled((c) => [...c, p.id]); toast("Cancelled. Logged in the feed."); }} />
            ))}
          </div>

          <div className="grid g2" style={{ marginTop: 16 }}>
            {mods.map((m) => (
              <Link key={m.id} to={m.id === "ge" ? "/ge" : `/m/${m.id}`} className="card tile" style={{ ["--c" as string]: m.color }}>
                <div className="th"><span className={`hd ${m.health}`} /><b>{m.name}</b>
                  <span className={`pill ${m.paused || stopped ? "bad" : m.mode === "autopilot" ? "lime" : ""}`}>{stopped || m.paused ? "paused" : m.mode}</span>
                  <span className="pill">{m.where}</span></div>
                <div className="st">{m.status}</div>
                <div style={{ height: 34, margin: "0 0 8px" }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={m.spark.map((v, i) => ({ i, v }))} margin={{ top: 2, bottom: 0, left: 0, right: 0 }}>
                      <Area type="monotone" dataKey="v" stroke={m.color} fill={m.color} fillOpacity={0.12} strokeWidth={1.6} dot={false} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <div className="kp">{m.kpi.map((k) => <div key={k.label}><b>{k.value}</b><small>{k.label}</small></div>)}</div>
              </Link>
            ))}
          </div>
        </div>

        <div className="card feed" style={{ position: "sticky", top: 76 }}>
          <div className="ch">LIVE FEED<span className="r muted sm">all modules · today</span></div>
          {cancelled.map((id) => {
            const p = PENDING.find((x) => x.id === id)!;
            return (
              <div className="ev" key={"c" + id}><time>now</time><span className="k blocked">✕</span>
                <div><b>You cancelled: {p.title}</b><small>{modById(mods, p.mod).name}</small></div></div>
            );
          })}
          {FEED.map((e, i) => {
            const m = modById(mods, e.mod);
            return (
              <div className="ev" key={i}>
                <time>{e.t}</time>
                <span className={`k ${e.kind}`}>{KIND_ICON[e.kind]}</span>
                <div><b>{e.text}</b><small><span style={{ color: m.color, fontWeight: 700 }}>{m.short}</span> · {e.sub}</small></div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
