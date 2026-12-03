import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, inr, WHO, type Client, type Pack, type Service } from "../api";
import { useHq } from "../App";
import { Sec } from "../ui";
import { AddClient } from "./Projects";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default function Services() {
  const { toast, ask } = useHq();
  const qc = useQueryClient();
  const nav = useNavigate();
  const cat = useQuery<{ services: Service[]; packages: Pack[] }>({ queryKey: ["catalog"], queryFn: () => api("/agency/catalog"), refetchInterval: false });
  const clients = useQuery<Client[]>({ queryKey: ["clients"], queryFn: () => api("/agency/clients") });
  const [tab, setTab] = useState<"packages" | "single">("packages");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [client, setClient] = useState<number>(0);
  const [adding, setAdding] = useState(false);
  const services = cat.data?.services ?? [];
  const groups = useMemo(() => [...new Set(services.map((s) => s.grp))], [services]);
  const name = (sid: string) => services.find((s) => s.sid === sid)?.name ?? sid;
  const lines = services.filter((s) => qty[s.sid]);
  const total = lines.reduce((a, s) => a + qty[s.sid] * s.price, 0);
  const items = lines.reduce((a, s) => a + qty[s.sid], 0);
  const quoteOnly = lines.some((s) => s.price === 0);
  const bump = (sid: string, d: number) => setQty((q) => ({ ...q, [sid]: Math.max(0, (q[sid] || 0) + d) }));
  const cid = client || clients.data?.[0]?.id || 0;
  const cname = clients.data?.find((c) => c.id === cid)?.name;
  const order = useMutation({
    mutationFn: (b: Record<string, unknown>) => api<{ projects: number[]; total: number }>("/agency/orders", b),
    onSuccess: (r) => { qc.invalidateQueries(); setQty({}); toast(`Order created · ${r.projects.length} project${r.projects.length === 1 ? "" : "s"}`); nav(`/projects/${r.projects[0]}`); },
    onError: (e: Error) => toast(e.message),
  });
  if (!cat.data) return cat.isError ? <div className="empty"><b>Can't load the catalog</b><button className="btn" style={{ marginTop: 10 }} onClick={() => cat.refetch()}>Retry</button></div> : <div className="muted">Loading…</div>;
  const packs = [...cat.data.packages].sort((a, b) => b.popular - a.popular);
  const noClient = !clients.data?.length;

  const picker = (
    <div className="who-bar">
      <span className="muted sm nowrap">Selling to</span>
      {noClient ? <span className="grow sm">no clients yet</span> :
        <select className="inp grow" value={cid} onChange={(e) => setClient(+e.target.value)} aria-label="Client">
          {clients.data!.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      <button className="btn sm" onClick={() => setAdding(true)}>+ New</button>
    </div>
  );

  const packages = (
    <>
      <div className="carousel">
        {packs.map((p) => (
          <div key={p.pid} className={`card pk ${p.popular ? "main" : ""}`}>
            <div className="row"><b className="grow" style={{ fontSize: 17 }}>{p.name}</b>{!!p.popular && <span className="pill lime">best value</span>}</div>
            <div className="muted sm">{p.tag}</div>
            <div className="price">{inr(p.price)}</div><div className="bill">{p.billing}</div>
            <ul>{p.items.map(([sid, , label]) => <li key={sid}><span>{name(sid)}</span><b>{label}</b></li>)}</ul>
            <button className={`btn block ${p.popular ? "pri" : ""}`} disabled={noClient || order.isPending}
              onClick={async () => (await ask({ title: `Sell ${p.name}?`, body: `Creates an order for ${cname} and one project per service.`, ok: "Create order" })) && order.mutate({ client_id: cid, package: p.pid })}>
              {noClient ? "Add a client first" : "Sell this package"}</button>
          </div>
        ))}
      </div>
      <p className="muted xs" style={{ margin: "10px 2px 0" }}>Prices are placeholders — set real ones before selling. Ad spend is paid by the client.</p>
    </>
  );

  const single = (
    <div className="list" style={{ paddingBottom: 4 }}>
      {groups.map((g) => (
        <div key={g}>
          <div className="grp">{g}</div>
          {services.filter((s) => s.grp === g).map((s) => (
            <div key={s.sid}>
              <div className="svc">
                <button className="grow" style={{ border: 0, background: "none", textAlign: "left", padding: 0, font: "inherit", color: "inherit" }}
                  onClick={() => setOpen(open === s.sid ? null : s.sid)} aria-expanded={open === s.sid}>
                  <div className="t">{s.name} <span className="muted xs">{open === s.sid ? "▴" : "▾"}</span></div>
                  <div className="s">{s.price ? `${rupees(s.price)} · ${s.unit}` : "on quote"}</div>
                </button>
                <div className="stepper">
                  <button onClick={() => bump(s.sid, -1)} aria-label={`less ${s.name}`}>−</button><span>{qty[s.sid] || 0}</span>
                  <button onClick={() => bump(s.sid, 1)} aria-label={`more ${s.name}`}>+</button></div>
              </div>
              {open === s.sid && <div className="flow">{s.steps.map(([x, who], i) => <span key={x} style={{ color: WHO[who].c }}>{i + 1}. {x}</span>)}</div>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );

  const cart = items > 0 && (
    <div className="cartbar">
      <div className="sum grow">
        <b>{rupees(total)}{quoteOnly ? " + quote" : ""}</b>
        <small className="ellipsis" style={{ display: "block" }}>{items} item{items === 1 ? "" : "s"} · + GST {rupees(Math.round(total * 0.18))}</small>
      </div>
      {noClient ? <button className="btn pri" onClick={() => setAdding(true)}>Add client</button> : <button className="btn pri" disabled={order.isPending}
        onClick={async () => (await ask({ title: "Create order?", body: `${items} item${items === 1 ? "" : "s"} for ${cname} · ${rupees(total)} + GST`, ok: "Create order" }))
          && order.mutate({ client_id: cid, lines: lines.map((s) => ({ sid: s.sid, qty: qty[s.sid] })) })}>Create order</button>}
      <button className="iconbtn desktop-hide" onClick={async () => (await ask({ title: "Clear the order?", ok: "Clear", danger: true })) && setQty({})} aria-label="Clear order">✕</button>
    </div>
  );

  return (
    <>
      {picker}
      <div className="seg" style={{ marginBottom: 14 }}>
        <button className={tab === "packages" ? "on" : ""} onClick={() => setTab("packages")}>Packages</button>
        <button className={tab === "single" ? "on" : ""} onClick={() => setTab("single")}>Single jobs{items ? ` · ${items}` : ""}</button>
      </div>
      {tab === "packages" ? packages : (
        <div className="cols">
          <div>{single}</div>
          <div className="mobile-hide">{cart || <div className="card muted sm">Add services with + to build an order.<br />One project per service, each with its own workflow.</div>}</div>
        </div>
      )}
      {tab === "single" && <div className="desktop-hide">{cart}</div>}
      {tab === "single" && items > 0 && <div className="desktop-hide" style={{ height: 76 }} />}
      <Sec>How it works</Sec>
      <p className="muted sm" style={{ margin: "0 2px" }}>Order → one project per service with its steps (Auto / You / Client / PC). Quotes and payment links to clients come with billing later.</p>
      <AddClient open={adding} onClose={() => setAdding(false)} onCreated={(id) => setClient(id)} />
    </>
  );
}
