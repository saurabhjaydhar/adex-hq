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

/** Tiny safe Markdown view for engine drafts (headings, lists, bold, code, links as text) — no HTML injection. */
function inline(t: string, key: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((x, i) =>
    x.startsWith("**") && x.endsWith("**") && x.length > 4 ? <b key={key + i}>{x.slice(2, -2)}</b>
      : x.startsWith("`") && x.endsWith("`") && x.length > 2 ? <code key={key + i}>{x.slice(1, -1)}</code> : x);
}
export function Md({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  let table: string[][] | null = null;
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const flush = () => {
    if (table) {
      const [head, ...rows] = table, k = out.length;
      out.push(<div className="tbl" key={`t${k}`}><table><thead><tr>{head.map((c, i) => <th key={i}>{inline(c, `th${k}-${i}`)}</th>)}</tr></thead>
        <tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, i) => <td key={i}>{inline(c, `td${k}-${j}-${i}`)}</td>)}</tr>)}</tbody></table></div>);
      table = null;
    }
    if (para.length) { out.push(<p key={`p${out.length}`}>{inline(para.join(" "), `p${out.length}`)}</p>); para = []; }
    if (list) {
      const items = list.items.map((x, i) => <li key={i}>{inline(x, `l${out.length}-${i}`)}</li>);
      out.push(list.ordered ? <ol key={`o${out.length}`}>{items}</ol> : <ul key={`u${out.length}`}>{items}</ul>);
      list = null;
    }
  };
  let fence: string[] | null = null;
  for (const raw of text.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const l = raw.trimEnd();
    if (/^\s*```/.test(l)) {
      if (fence) { out.push(<pre key={`f${out.length}`}>{fence.join("\n")}</pre>); fence = null; } else { flush(); fence = []; }
      continue;
    }
    if (fence) { fence.push(raw); continue; }
    const h = /^(#{1,4})\s+(.*)/.exec(l), ul = /^\s*[-*•]\s+(.*)/.exec(l), ol = /^\s*\d+[.)]\s+(.*)/.exec(l);
    if (!l.trim()) { flush(); continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { flush(); out.push(<hr key={`r${out.length}`} />); continue; }
    if (h) { flush(); const n = h[1].length; out.push(n === 1 ? <h3 key={out.length}>{inline(h[2], `h${out.length}`)}</h3> : <h4 key={out.length}>{inline(h[2], `h${out.length}`)}</h4>); continue; }
    if (/^\s*\|/.test(l)) {
      if (/^\s*\|?[\s:|-]+$/.test(l) && l.includes("-")) continue;  // divider row
      if (!table) flush();
      (table ??= []).push(cells(l));
      continue;
    }
    if (table) flush();
    if (ul || ol) {
      if (para.length) flush();
      const ordered = !!ol;
      if (list && list.ordered !== ordered) flush();
      if (!list) list = { ordered, items: [] };
      list.items.push((ul ?? ol)![1]);
      continue;
    }
    if (list) flush();
    para.push(l);
  }
  flush();
  if (fence) out.push(<pre key="fend">{(fence as string[]).join("\n")}</pre>);
  return <div className="mdv">{out}</div>;
}

export const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};
