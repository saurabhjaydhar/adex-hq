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
        <label className="lbl" htmlFor="em">Email</label>
        <input id="em" className="inp" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label className="lbl" htmlFor="pw" style={{ marginTop: 10 }}>Password</label>
        <input id="pw" className="inp" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        {err && <p style={{ color: "var(--red)", fontSize: 13 }}>{err}</p>}
        <button className="btn pri" style={{ width: "100%", marginTop: 14, padding: 11 }} disabled={busy}>{busy ? "…" : "Sign in"}</button>
        <p className="muted sm" style={{ marginBottom: 0 }}>No login yet? The workspace owner creates it.</p>
      </form>
    </div>
  );
}
