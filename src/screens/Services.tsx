import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, inr, WHO, type Client, type Pack, type Service } from "../api";
import { useHq } from "../App";

export default function Services() {
  const { toast } = useHq();
  const qc = useQueryClient();
  const nav = useNavigate();
  const cat = useQuery<{ services: Service[]; packages: Pack[] }>({ queryKey: ["catalog"], queryFn: () => api("/agency/catalog"), refetchInterval: false });
  const clients = useQuery<Client[]>({ queryKey: ["clients"], queryFn: () => api("/agency/clients") });
  const [qty, setQty] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [client, setClient] = useState<number>(0);
  const services = cat.data?.services ?? [];
  const groups = useMemo(() => [...new Set(services.map((s) => s.grp))], [services]);
  const name = (sid: string) => services.find((s) => s.sid === sid)?.name ?? sid;
  const total = services.reduce((a, s) => a + (qty[s.sid] || 0) * s.price, 0);
  const quoteOnly = services.some((s) => s.price === 0 && qty[s.sid]);
  const bump = (sid: string, d: number) => setQty((q) => ({ ...q, [sid]: Math.max(0, (q[sid] || 0) + d) }));
  const cid = client || clients.data?.[0]?.id || 0;
  const order = useMutation({
    mutationFn: (b: Record<string, unknown>) => api<{ projects: number[]; total: number }>("/agency/orders", { client_id: cid, ...b }),
    onSuccess: (r) => { qc.invalidateQueries(); setQty({}); toast(`Order created · ${r.projects.length} projects`); nav(`/projects?p=${r.projects[0]}`); },
    onError: (e: Error) => toast(e.message),
  });
  if (!cat.data) return <div className="muted">Loading…</div>;
  const noClient = !clients.data?.length;

  return (
    <>
      <div className="ch" style={{ marginBottom: 10 }}>PACKAGES<span className="r muted sm">prices are placeholders · set real ones before selling</span></div>
      <div className="grid pks">
        {cat.data.packages.map((p) => (
          <div key={p.pid} className="card pk" style={p.popular ? { borderColor: "var(--lime)" } : undefined}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}><b style={{ fontSize: 16, flex: 1 }}>{p.name}</b>{!!p.popular && <span className="pill lime">main</span>}</div>
            <div className="muted sm">{p.tag}</div>
            <div className="price">{inr(p.price)}<small> {p.billing}</small></div>
            <ul>{p.items.map(([sid, , label]) => <li key={sid}><span>{name(sid)}</span><b>{label}</b></li>)}</ul>
            <button className={`btn ${p.popular ? "pri" : ""}`} style={{ width: "100%" }} disabled={noClient || order.isPending}
              onClick={() => confirm(`Create order: ${p.name} for ${clients.data?.find((c) => c.id === cid)?.name}?`) && order.mutate({ package: p.pid })}>
              Sell to selected client</button>
          </div>
        ))}
      </div>

      <div className="split" style={{ marginTop: 18 }}>
        <div className="card">
          <div className="ch">SERVICES · SINGLE JOBS<span className="r muted sm">each has its own workflow</span></div>
          {groups.map((g) => (
            <div key={g}>
              <div className="grp">{g}</div>
              {services.filter((s) => s.grp === g).map((s) => (
                <div key={s.sid}>
                  <div className="svc">
                    <button className="lnk" onClick={() => setOpen(open === s.sid ? null : s.sid)}>{open === s.sid ? "▾" : "▸"}</button>
                    <div style={{ flex: 1, minWidth: 0 }}><b>{s.name}</b><small>{s.engine}</small></div>
                    <span className="muted sm" style={{ width: 92, textAlign: "right" }}>{inr(s.price)}{s.price ? <><br /><small>{s.unit}</small></> : null}</span>
                    <div className="stepper"><button onClick={() => bump(s.sid, -1)}>−</button><span>{qty[s.sid] || 0}</span><button onClick={() => bump(s.sid, 1)}>+</button></div>
                  </div>
                  {open === s.sid && <div className="flowline">{s.steps.map(([x, who], i) => <span key={x} style={{ color: WHO[who].c }}>{i + 1}. {x}</span>)}</div>}
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="card" style={{ position: "sticky", top: 76 }}>
          <div className="ch">QUOTE → ORDER</div>
          <label className="lbl">Client</label>
          {noClient ? <p className="sm">No clients yet. <Link to="/projects">Add a client first →</Link></p> :
            <select className="btn" style={{ width: "100%", textAlign: "left" }} value={cid} onChange={(e) => setClient(+e.target.value)}>
              {clients.data!.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          <div style={{ margin: "12px 0" }}>
            {services.filter((s) => qty[s.sid]).map((s) => <div key={s.sid} className="qrow"><span>{s.name} × {qty[s.sid]}</span><b>{s.price ? inr(s.price * qty[s.sid]) : "quote"}</b></div>)}
            {!Object.values(qty).some(Boolean) && <p className="muted sm">Add services with +</p>}
          </div>
          <div className="qrow tot"><span>Total {quoteOnly && <small className="muted">(+ build quote)</small>}</span><b>₹{total.toLocaleString("en-IN")}</b></div>
          <div className="qrow"><span className="muted sm">GST 18 %</span><span className="muted sm">₹{Math.round(total * 0.18).toLocaleString("en-IN")}</span></div>
          <button className="btn pri" style={{ width: "100%", marginTop: 14 }} disabled={noClient || !Object.values(qty).some(Boolean) || order.isPending}
            onClick={() => order.mutate({ lines: Object.entries(qty).filter(([, n]) => n).map(([sid, n]) => ({ sid, qty: n })) })}>Create order + projects</button>
          <p className="muted sm" style={{ margin: "12px 0 0" }}>One project per service, each with its workflow. Sending quotes / payment links to clients comes with billing (later). Ad spend is paid by the client, separate from fees.</p>
        </div>
      </div>
    </>
  );
}
