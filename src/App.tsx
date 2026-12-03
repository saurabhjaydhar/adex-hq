import { createContext, useContext, useState } from "react";
import { NavLink, Route, Routes, useLocation, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Autopilot as AP, type Me, type Module } from "./api";
import { MODULE_INFO } from "./modules";
import Tower from "./screens/Tower";
import Autopilot from "./screens/Autopilot";
import GrowthEngine from "./screens/GrowthEngine";
import Services from "./screens/Services";
import Projects from "./screens/Projects";
import Login from "./screens/Login";

interface Hq { me: Me; ap?: AP; toast: (t: string) => void; mod: (id: string) => Module | undefined }
const Ctx = createContext<Hq>(null!);
export const useHq = () => useContext(Ctx);

const TITLES: Record<string, string> = {
  "/": "Control tower", "/autopilot": "Autopilot", "/ge": "Growth Engine", "/projects": "Projects & clients", "/services": "Services & packages",
};

function Soon() {
  const { id } = useParams();
  const { mod } = useHq();
  return <div className="card"><b>{mod(id || "")?.name}</b><p className="muted">This module's screen comes in the next milestone. Its autopilot mode and pause already work in Autopilot.</p></div>;
}

export default function App() {
  const qc = useQueryClient();
  const me = useQuery<Me>({ queryKey: ["me"], queryFn: () => api("/me"), retry: false, refetchInterval: false });
  const ap = useQuery<AP>({ queryKey: ["autopilot"], queryFn: () => api("/autopilot"), enabled: me.isSuccess });
  const [msg, setMsg] = useState("");
  const loc = useLocation();
  const toast = (t: string) => { setMsg(t); window.setTimeout(() => setMsg(""), 2600); };
  const stopAll = useMutation({
    mutationFn: (stopped: boolean) => api("/autopilot", { stopped }),
    onSuccess: (_d, stopped) => { qc.invalidateQueries(); toast(stopped ? "Everything stopped. Nothing runs until you resume." : "Autopilot resumed"); },
  });
  const logout = useMutation({ mutationFn: () => api("/logout", {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }) });

  if (me.isLoading) return <div className="login muted">Loading…</div>;
  if (me.error instanceof ApiError && me.error.status === 401) return <Login onDone={() => qc.invalidateQueries({ queryKey: ["me"] })} />;
  if (me.error) return <div className="login"><div className="card"><b>HQ core is not reachable</b><p className="muted">Start it: <code>python server/hq.py serve --dev</code></p></div></div>;
  const m = me.data!;
  const mod = (id: string) => m.modules.find((x) => x.id === id);
  const stopped = !!ap.data?.stopped;
  const autoCount = m.modules.filter((x) => ap.data?.modules?.[x.id]?.mode === "autopilot" && !ap.data?.modules?.[x.id]?.paused).length;
  const groups: [string, Module[]][] = [
    ["MODULES", m.modules.filter((x) => !x.owner_only && x.id !== "adex")],
    ["OWNER ONLY", m.modules.filter((x) => x.owner_only)],
  ];

  return (
    <Ctx.Provider value={{ me: m, ap: ap.data, toast, mod }}>
      <div className="shell">
        <nav className="nav">
          <div className="brand"><i>A</i><div><b>Adex HQ</b><small>one place, everything</small></div></div>
          <NavLink to="/" end className="nl"><span className="ic">◉</span>Control tower</NavLink>
          <NavLink to="/autopilot" className="nl"><span className="ic">⚙</span>Autopilot</NavLink>
          {mod("adex") && <>
            <div className="navh">AGENCY</div>
            <NavLink to="/projects" className="nl"><span className="ic">▤</span>Projects & clients</NavLink>
            <NavLink to="/services" className="nl"><span className="ic">◫</span>Services & packages</NavLink>
          </>}
          {groups.filter(([, l]) => l.length).map(([h, list]) => (
            <div key={h}>
              <div className="navh">{h}</div>
              {list.map((x) => {
                const st = ap.data?.modules?.[x.id];
                return (
                  <NavLink key={x.id} to={MODULE_INFO[x.id]?.route ?? `/m/${x.id}`} className="nl">
                    <span className="dot" style={{ background: x.color }} />{x.name}
                    <span className={`md ${st?.mode}`}>{st?.paused ? "paused" : st?.mode === "autopilot" ? "auto" : st?.mode}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
          <div className="ws">
            <div><b>{m.workspace.name}</b><small>{m.role} · plan {m.workspace.plan}</small></div>
            {!m.dev && <button className="btn" onClick={() => logout.mutate()}>Sign out</button>}
          </div>
          <div className="foot">Selling: {m.selling ? "on" : "off"}{m.dev ? " · DEV (no login)" : ""}</div>
        </nav>
        <div className="main">
          <header className="topbar">
            <h1>{TITLES[loc.pathname] ?? mod(loc.pathname.split("/")[2] || "")?.name ?? "Adex HQ"}</h1>
            <span className={`live ${stopped ? "off" : ""}`}><i />{stopped ? "All autopilot stopped" : `Autopilot on · ${autoCount} module${autoCount === 1 ? "" : "s"}`}</span>
            <button className={`stopall ${stopped ? "resume" : ""}`} disabled={stopAll.isPending}
              onClick={() => (stopped || confirm("Stop ALL autopilot? Queued actions wait until you resume.")) && stopAll.mutate(!stopped)}>
              {stopped ? "▶ Resume" : "■ Stop all"}
            </button>
          </header>
          <div className="page">
            <Routes>
              <Route path="/" element={<Tower />} />
              <Route path="/autopilot" element={<Autopilot />} />
              <Route path="/ge" element={<GrowthEngine />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/services" element={<Services />} />
              <Route path="/m/:id" element={<Soon />} />
              <Route path="*" element={<div className="card muted">Not found.</div>} />
            </Routes>
          </div>
        </div>
      </div>
      <nav className="tabbar">
        <NavLink to="/" end><span>◉</span>Tower</NavLink>
        <NavLink to="/autopilot"><span>⚙</span>Autopilot</NavLink>
        <NavLink to="/projects"><span>▤</span>Projects</NavLink>
        <NavLink to="/ge"><span>↗</span>Growth</NavLink>
      </nav>
      {msg && <div className="toast">{msg}</div>}
    </Ctx.Provider>
  );
}
