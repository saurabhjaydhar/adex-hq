import { useState } from "react";
import { api } from "../api";

export default function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await api("/login", { email, password: pw }); onDone(); } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  };
  return (
    <div className="login">
      <form className="card" onSubmit={go}>
        <div className="brand" style={{ padding: "0 0 14px" }}><i>A</i><div><b>Adex HQ</b><small>sign in</small></div></div>
        <label className="lbl">Email</label>
        <input className="inp" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label className="lbl" style={{ marginTop: 10 }}>Password</label>
        <input className="inp" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        {err && <p style={{ color: "var(--red)", fontSize: 13 }}>{err}</p>}
        <button className="btn pri" style={{ width: "100%", marginTop: 14, padding: 11 }} disabled={busy}>{busy ? "…" : "Sign in"}</button>
        <p className="muted sm" style={{ marginBottom: 0 }}>First time? On the PC run: <code>python adex-hq/deploy/deploy.py set-password --email you@…</code> and follow it.</p>
      </form>
    </div>
  );
}
