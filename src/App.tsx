import { createContext, useContext, useState } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router";
import { MODULES, type Mod, type ModuleId, type Mode } from "./mock";
import Tower from "./screens/Tower";
import Autopilot from "./screens/Autopilot";
import GrowthEngine from "./screens/GrowthEngine";
import Services from "./screens/Services";
import Projects from "./screens/Projects";

interface Hq {
  mods: Mod[];
  stopped: boolean;
  setStopped: (v: boolean) => void;
  setMode: (id: ModuleId, m: Mode) => void;
  setPaused: (id: ModuleId, p: boolean) => void;
  toast: (t: string) => void;
}
const Ctx = createContext<Hq>(null!);
export const useHq = () => useContext(Ctx);
export const modById = (mods: Mod[], id: ModuleId) => mods.find((m) => m.id === id)!;

const TITLES: Record<string, string> = { "/": "Control tower", "/autopilot": "Autopilot", "/ge": "Growth Engine", "/projects": "Projects & clients", "/services": "Services & packages" };

export default function App() {
  const [mods, setMods] = useState(MODULES);
  const [stopped, setStopped] = useState(false);
  const [msg, setMsg] = useState("");
  const loc = useLocation();
  const toast = (t: string) => { setMsg(t); window.setTimeout(() => setMsg(""), 2400); };
  const setMode = (id: ModuleId, m: Mode) => setMods((a) => a.map((x) => (x.id === id ? { ...x, mode: m } : x)));
  const setPaused = (id: ModuleId, p: boolean) => setMods((a) => a.map((x) => (x.id === id ? { ...x, paused: p } : x)));
  const autoCount = mods.filter((m) => m.mode === "autopilot" && !m.paused).length;

  return (
    <Ctx.Provider value={{ mods, stopped, setStopped, setMode, setPaused, toast }}>
      <div className="shell">
        <nav className="nav">
          <div className="brand"><i>A</i><div><b>Adex HQ</b><small>one place, everything</small></div></div>
          <NavLink to="/" end className="nl"><span className="ic">◉</span>Control tower</NavLink>
          <NavLink to="/autopilot" className="nl"><span className="ic">⚙</span>Autopilot</NavLink>
          <div className="navh">AGENCY</div>
          <NavLink to="/projects" className="nl"><span className="ic">▤</span>Projects & clients</NavLink>
          <NavLink to="/services" className="nl"><span className="ic">◫</span>Services & packages</NavLink>
          {[["MODULES · SELLABLE LATER", ["ge", "cp", "adex", "rs"]], ["OWNER ONLY", ["tmx"]]].map(([h, ids]) => (
            <div key={h as string}>
              <div className="navh">{h as string}</div>
              {mods.filter((m) => (ids as string[]).includes(m.id)).map((m) => (
                <NavLink key={m.id} to={m.id === "ge" ? "/ge" : `/m/${m.id}`} className="nl">
                  <span className="dot" style={{ background: m.color }} />{m.name}
                  <span className={`md ${m.mode}`}>{m.paused ? "paused" : m.mode === "autopilot" ? "auto" : m.mode}</span>
                </NavLink>
              ))}
            </div>
          ))}
          <div className="ws">
            <div><b>Adex</b><small>Owner · plan Internal</small></div><span className="pill">1 workspace</span>
          </div>
          <div className="foot">Selling: off · sample screens</div>
        </nav>
        <div className="main">
          <header className="topbar">
            <h1>{TITLES[loc.pathname] ?? "Module"}<span className="sample">SAMPLE DATA</span></h1>
            <span className={`live ${stopped ? "off" : ""}`}><i />{stopped ? "All autopilot stopped" : `Autopilot on · ${autoCount} modules`}</span>
            <button className={`stopall ${stopped ? "resume" : ""}`}
              onClick={() => { setStopped(!stopped); toast(stopped ? "Autopilot resumed" : "Everything stopped. Nothing runs until you resume."); }}>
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
              <Route path="*" element={<div className="card muted">This module screen comes after the samples are approved.</div>} />
            </Routes>
          </div>
        </div>
      </div>
      <nav className="tabbar">
        <NavLink to="/" end><span>◉</span>Tower</NavLink>
        <NavLink to="/autopilot"><span>⚙</span>Autopilot</NavLink>
        <NavLink to="/projects"><span>▤</span>Projects</NavLink>
        <NavLink to="/services"><span>◫</span>Services</NavLink>
      </nav>
      {msg && <div className="toast">{msg}</div>}
    </Ctx.Provider>
  );
}
