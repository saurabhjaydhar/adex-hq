import { useMemo, useState } from "react";
import { PACKAGES, SERVICES, inr } from "../agency";
import { useHq } from "../App";

const GROUPS = ["Strategy", "Ads & leads", "Video", "Social", "Automation & AI", "Build"] as const;
const name = (id: string) => SERVICES.find((s) => s.id === id)?.name ?? id;

export default function Services() {
  const { toast } = useHq();
  const [qty, setQty] = useState<Record<string, number>>({ audit: 1, reel: 4 });
  const [open, setOpen] = useState<string | null>("videoad");
  const total = useMemo(() => SERVICES.reduce((a, s) => a + (qty[s.id] || 0) * s.price, 0), [qty]);
  const quoteOnly = SERVICES.some((s) => s.price === 0 && qty[s.id]);
  const bump = (id: string, d: number) => setQty((q) => ({ ...q, [id]: Math.max(0, (q[id] || 0) + d) }));

  return (
    <>
      <div className="ch" style={{ marginBottom: 10 }}>PACKAGES<span className="r muted sm">prices are placeholders · edit in settings</span></div>
      <div className="grid pks">
        {PACKAGES.map((p) => (
          <div key={p.id} className="card pk" style={p.popular ? { borderColor: "var(--lime)" } : undefined}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}><b style={{ fontSize: 16, flex: 1 }}>{p.name}</b>{p.popular && <span className="pill lime">most sold</span>}</div>
            <div className="muted sm">{p.tag}</div>
            <div className="price">{inr(p.price)}<small> {p.billing}</small></div>
            <ul>{p.items.map(([id, q]) => <li key={id}><span>{name(id)}</span><b>{q}</b></li>)}</ul>
            <button className={`btn ${p.popular ? "pri" : ""}`} style={{ width: "100%" }} onClick={() => toast(`New order: ${p.name} → pick client`)}>Sell to a client</button>
          </div>
        ))}
      </div>

      <div className="split" style={{ marginTop: 18 }}>
        <div className="card">
          <div className="ch">SERVICES · SINGLE JOBS<span className="r muted sm">each has its own workflow</span></div>
          {GROUPS.map((g) => (
            <div key={g}>
              <div className="grp">{g}</div>
              {SERVICES.filter((s) => s.group === g).map((s) => (
                <div key={s.id}>
                  <div className="svc">
                    <button className="lnk" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? "▾" : "▸"}</button>
                    <div style={{ flex: 1, minWidth: 0 }}><b>{s.name}</b><small>{s.engine}</small></div>
                    <span className="muted sm" style={{ width: 92, textAlign: "right" }}>{inr(s.price)}{s.price ? <><br /><small>{s.unit}</small></> : null}</span>
                    <div className="stepper"><button onClick={() => bump(s.id, -1)}>−</button><span>{qty[s.id] || 0}</span><button onClick={() => bump(s.id, 1)}>+</button></div>
                  </div>
                  {open === s.id && <div className="flowline">{s.steps.map((x, i) => <span key={x} className={/approval|OK|Launch/.test(x) ? "you" : ""}>{i + 1}. {x}</span>)}</div>}
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="card" style={{ position: "sticky", top: 76 }}>
          <div className="ch">QUOTE BUILDER</div>
          <label className="lbl">Client</label>
          <select className="btn" style={{ width: "100%", textAlign: "left" }}><option>Smile Dental Clinic</option><option>New client…</option></select>
          <div style={{ margin: "12px 0" }}>
            {SERVICES.filter((s) => qty[s.id]).map((s) => (
              <div key={s.id} className="qrow"><span>{s.name} × {qty[s.id]}</span><b>{s.price ? inr(s.price * qty[s.id]) : "quote"}</b></div>
            ))}
            {!Object.values(qty).some(Boolean) && <p className="muted sm">Add services with +</p>}
          </div>
          <div className="qrow tot"><span>Total {quoteOnly && <small className="muted">(+ build quote)</small>}</span><b>{inr(total)}</b></div>
          <div className="qrow"><span className="muted sm">GST 18 %</span><span className="muted sm">{inr(Math.round(total * 0.18))}</span></div>
          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button className="btn pri" style={{ flex: 1 }} onClick={() => toast("Quote PDF + payment link (needs your OK to send)")}>Make quote</button>
            <button className="btn" onClick={() => toast("Saved as custom package")}>Save as package</button>
          </div>
          <p className="muted sm" style={{ margin: "12px 0 0" }}>On payment → order → one project per service, each with its workflow. Ad spend is paid by the client, separate from fees.</p>
        </div>
      </div>
    </>
  );
}
