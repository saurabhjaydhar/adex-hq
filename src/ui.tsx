import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/* Small shared UI pieces: icons, bottom sheet, desktop check, section header, empty state. */

const P: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  projects: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  sell: "M3 12V4h8l10 10-8 8L3 12zM7.5 8.5h.01",
  growth: "M3 17l6-6 4 4 8-8M15 7h6v6",
  phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  more: "M4 6h16M4 12h16M4 18h16",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 2h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
};
export function Icon({ name }: { name: keyof typeof P | string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] ?? P.more} />
    </svg>
  );
}

export function useIsDesktop() {
  const q = "(min-width: 900px)";
  const [d, setD] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setD(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return d;
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = ""; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="row" style={{ marginBottom: 8 }}><h3 className="grow">{title}</h3><button className="iconbtn" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

/** In-app confirm (replaces window.confirm): const [confirmEl, ask] = useConfirm(); if (await ask({...})) … */
export interface Ask { title: string; body?: string; ok: string; danger?: boolean; reason?: boolean }
export function useConfirm(): [ReactNode, (a: Ask) => Promise<false | string>, () => void] {
  const [cur, setCur] = useState<Ask | null>(null);
  const [reason, setReason] = useState("");
  const res = useRef<(v: false | string) => void>(() => {});
  const ask = useCallback((a: Ask) => new Promise<false | string>((r) => { res.current(false); res.current = r; setReason(""); setCur(a); }), []);
  const close = (v: false | string) => { setCur(null); const r = res.current; res.current = () => {}; r(v); };
  const cancel = useCallback(() => { setCur(null); const r = res.current; res.current = () => {}; r(false); }, []);
  const el = (
    <Sheet open={!!cur} onClose={() => close(false)} title={cur?.title ?? ""}>
      {cur?.body && <p className="muted sm" style={{ marginTop: 0 }}>{cur.body}</p>}
      {cur?.reason && <textarea className="inp" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />}
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn grow" onClick={() => close(false)}>Cancel</button>
        <button className={`btn grow ${cur?.danger ? "dan" : "pri"}`} onClick={() => close(reason.trim() || "yes")}>{cur?.ok}</button>
      </div>
    </Sheet>
  );
  return [el, ask, cancel];
}

export function Sec({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return <div className="sec">{children}{right && <span className="r">{right}</span>}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children}</div>;
}

export const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};
