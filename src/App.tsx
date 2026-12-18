import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Autopilot as AP, type Me, type Module, type Tower as T } from "./api";
import { MODULE_INFO } from "./modules";
import { Icon, useConfirm } from "./ui";
import Tower from "./screens/Tower";
import Autopilot from "./screens/Autopilot";
import GrowthEngine from "./screens/GrowthEngine";
import Services from "./screens/Services";
import Projects from "./screens/Projects";
import More from "./screens/More";
import Login from "./screens/Login";

interface Hq { me: Me; ap?: AP; toast: (t: string) => void; mod: (id: string) => Module | undefined; ask: ReturnType<typeof useConfirm>[1] }
const Ctx = createContext<Hq>(null!);
export const useHq = () => useContext(Ctx);

const TABS = [
  { to: "/", end: true, icon: "home", label: "Home" },
  { to: "/projects", icon: "projects", label: "Projects" },
  { to: "/sell", icon: "sell", label: "Sell" },
  { to: "/ge", icon: "growth", label: "Growth" },
  { to: "/more", icon: "more", label: "More" },
];

function title(path: string, mod: (id: string) => Module | undefined) {
  if (path === "/") return "Home";
  if (path.startsWith("/projects/")) return "Project";
  if (path.startsWith("/projects")) return "Projects";
  if (path.startsWith("/sell")) return "Sell";
  if (path.startsWith("/ge/")) return "Growth Engine";
  if (path.startsWith("/ge")) return "Growth Engine";
  if (path.startsWith("/autopilot")) return "Autopilot";
  if (path.startsWith("/more")) return "More";
  if (path.startsWith("/m/")) return mod(path.split("/")[2])?.name ?? "Module";
  return "Adex HQ";
}

function Soon() {
  const { id } = useParams();
  const { mod } = useHq();
  return <div className="card"><b>{mod(id || "")?.name}</b><p className="muted sm">This module's screen comes in a later milestone. Its autopilot mode and pause already work in Autopilot.</p></div>;
}

export default function App() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const loc = useLocation();
  const me = useQuery<Me>({ queryKey: ["me"], queryFn: () => api("/me"), retry: false, refetchInterval: false });
  const ap = useQuery<AP>({ queryKey: ["autopilot"], queryFn: () => api("/autopilot"), enabled: me.isSuccess });
  const tw = useQuery<T>({ queryKey: ["tower"], queryFn: () => api("/tower"), enabled: me.isSuccess, refetchInterval: 5000 });
  const [msg, setMsg] = useState("");
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const tmr = useRef(0);
  const toast = (t: string) => { setMsg(t); window.clearTimeout(tmr.current); tmr.current = window.setTimeout(() => setMsg(""), 2800); };
  const [confirmEl, ask, cancelAsk] = useConfirm();
  const loggedOut = me.error instanceof ApiError && me.error.status === 401;
  // close an open confirm sheet on logout — in an effect: setState during render looped (React #301, blank login page)
  useEffect(() => { if (loggedOut) cancelAsk(); }, [loggedOut, cancelAsk]);
  const stopAll = useMutation({
    mutationFn: (stopped: boolean) => api("/autopilot", { stopped }),
    onSuccess: (_d, stopped) => { qc.invalidateQueries(); toast(stopped ? "Everything stopped. Nothing runs until you resume." : "Autopilot resumed"); },
    onError: (e: Error) => toast(e.message),
  });

  if (me.isLoading) return <div className="login muted">Loading…</div>;
  if (loggedOut) { return <Login onDone={() => qc.invalidateQueries({ queryKey: ["me"] })} />; }
  if (me.error && !me.data) return <div className="login"><div className="card"><b>HQ is not reachable</b><p className="muted sm">Check your connection and reload.</p></div></div>;
  const m = me.data!;
  const mod = (id: string) => m.modules.find((x) => x.id === id);
  const stopped = !!ap.data?.stopped;
  const autoCount = m.modules.filter((x) => ap.data?.modules?.[x.id]?.mode === "autopilot" && !ap.data?.modules?.[x.id]?.paused).length;
  const needs = tw.data?.needs.length ?? 0;
  const depth = loc.pathname.split("/").filter(Boolean).length;
  const isDetail = depth >= 2 || loc.pathname.startsWith("/autopilot") || loc.pathname.startsWith("/m/");
  const toggleStop = async () => {
    if (!stopped && !(await ask({ title: "Stop everything?", body: "Every module and PC job stops. Queued actions wait until you resume.", ok: "■ Stop all", danger: true }))) return;
    const held = tw.data?.pending.length ?? 0;
    if (stopped && held && !(await ask({ title: "Resume autopilot?", body: `${held} queued action${held === 1 ? "" : "s"} get a fresh ${ap.data?.cancel_window_min ?? 15}-minute cancel window, then run.`, ok: "▶ Resume" }))) return;
    stopAll.mutate(!stopped);
  };
  const seg1 = loc.pathname.split("/")[1];
  const goBack = () => (loc.key !== "default" ? nav(-1) : nav(["autopilot", "m"].includes(seg1) ? "/more" : `/${seg1}`));

  return (
    <Ctx.Provider value={{ me: m, ap: ap.data, toast, mod, ask }}>
      <div className="shell">
        <nav className="side">
          <div className="brand"><i>A</i><div><b>Adex HQ</b><small>{m.workspace.name} · {m.role}</small></div></div>
          {TABS.slice(0, 4).map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} className="nl"><Icon name={t.icon} />{t.label}
              {t.to === "/" && needs > 0 && <span className="badge">{needs}</span>}</NavLink>
          ))}
          <NavLink to="/autopilot" className="nl"><Icon name="gear" />Autopilot</NavLink>
          <div className="navh">MODULES</div>
          {m.modules.filter((x) => x.id !== "adex").map((x) => {
            const st = ap.data?.modules?.[x.id];
            return (
              <NavLink key={x.id} to={MODULE_INFO[x.id]?.route ?? `/m/${x.id}`} className="nl">
                <span className="dot" style={{ background: x.color }} />{x.name}
                <span className={`md ${st?.mode}`}>{st?.paused ? "paused" : st?.mode === "autopilot" ? "auto" : st?.mode}</span>
              </NavLink>
            );
          })}
          <div className="ws">
            <div className="grow"><b>{m.workspace.name}</b><small>plan {m.workspace.plan} · selling {m.selling ? "on" : "off"}</small></div>
            <NavLink to="/more" className="btn sm">More</NavLink>
          </div>
        </nav>

        <div className="main">
          <header className="top">
            {isDetail && <button className="back desktop-hide" onClick={goBack} aria-label="Back">‹</button>}
            <h1>{title(loc.pathname, mod)}</h1>
            <NavLink to="/autopilot" className={`ap-pill ${stopped ? "off" : ""}`} aria-label="Autopilot status">
              <i /><span className="ap-txt">{stopped ? "Stopped" : `${autoCount} on auto`}</span>
            </NavLink>
            <button className={`stop ${stopped ? "resume" : ""}`} disabled={stopAll.isPending} onClick={toggleStop}>{stopped ? "▶ Resume" : "■ Stop"}</button>
          </header>
          <div className="page">
            {stopped && (
              <div className="banner"><span className="grow"><b>All autopilot is stopped.</b> Nothing runs until you resume.</span>
                <button className="btn sm" onClick={toggleStop}>Resume</button></div>
            )}
            <Routes>
              <Route path="/" element={<Tower />} />
              <Route path="/autopilot" element={<Autopilot />} />
              <Route path="/ge" element={<GrowthEngine />} />
              <Route path="/ge/:slug" element={<GrowthEngine />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/projects/:id" element={<Projects />} />
              <Route path="/sell" element={<Services />} />
              <Route path="/services" element={<Navigate to="/sell" replace />} />
              <Route path="/more" element={<More />} />
              <Route path="/m/:id" element={<Soon />} />
              <Route path="*" element={<div className="card muted">Not found.</div>} />
            </Routes>
          </div>
        </div>
      </div>
      <nav className="tabs" aria-label="Main">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}><Icon name={t.icon} />{t.label}
            {t.to === "/" && needs > 0 && <span className="badge">{needs}</span>}</NavLink>
        ))}
      </nav>
      {msg && <div className="toast" role="status">{msg}</div>}
      {confirmEl}
    </Ctx.Provider>
  );
}
