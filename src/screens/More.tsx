import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { MODULE_INFO } from "../modules";
import { useHq } from "../App";
import { Icon, Sec } from "../ui";

export default function More() {
  const { me, ap } = useHq();
  const qc = useQueryClient();
  const logout = useMutation({ mutationFn: () => api("/logout", {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }) });
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  return (
    <>
      <div className="list">
        <Link to="/autopilot" className="item">
          <div className="ico"><Icon name="gear" /></div>
          <div className="grow"><span className="t">Autopilot</span><span className="s">{ap?.stopped ? "Everything stopped" : "Modes, pause, cancel window, Stop all"}</span></div>
          <span className="chev">›</span>
        </Link>
      </div>

      <Sec>Modules</Sec>
      <div className="list">
        {me.modules.map((m) => {
          const st = ap?.modules?.[m.id];
          return (
            <Link key={m.id} to={MODULE_INFO[m.id]?.route ?? `/m/${m.id}`} className="item">
              <div className="ico" style={{ background: m.color, color: "#111", fontWeight: 900, fontSize: 12 }}>{MODULE_INFO[m.id]?.short}</div>
              <div className="grow"><span className="t">{m.name}</span>
                <span className="s">{st?.paused ? "paused" : st?.mode} · {m.loc}{MODULE_INFO[m.id]?.ready ? "" : " · screen coming later"}</span></div>
              <span className="chev">›</span>
            </Link>
          );
        })}
      </div>

      <Sec>Workspace</Sec>
      <div className="list">
        <div className="item">
          <div className="ico">{me.workspace.name.slice(0, 1)}</div>
          <div className="grow"><span className="t">{me.workspace.name}</span><span className="s">{me.user.email} · {me.role} · plan {me.workspace.plan} · selling {me.selling ? "on" : "off"}</span></div>
        </div>
        {!standalone && (
          <div className="item">
            <div className="ico"><Icon name="phone" /></div>
            <div className="grow"><span className="t">Install on your phone</span><span className="s">Browser menu → “Add to Home screen”. Opens full screen like an app.</span></div>
          </div>
        )}
      </div>

      {!me.dev && <button className="btn dan block" style={{ marginTop: 18 }} disabled={logout.isPending} onClick={() => logout.mutate()}>Sign out</button>}
      <p className="muted xs" style={{ textAlign: "center", marginTop: 16 }}>Adex HQ · {me.dev ? "local dev" : "VPS"}</p>
    </>
  );
}
