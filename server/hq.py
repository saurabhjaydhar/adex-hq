#!/usr/bin/env python
"""Adex HQ core — stdlib only (http.server + sqlite3). SaaS-ready: every row belongs to a workspace, every module
call checks the workspace's entitlement.

  python server/hq.py init                      # create DB + workspace "adex" + seed catalog (idempotent)
  python server/hq.py set-password --email you@x  # create/update the owner login (asks for the password)
  python server/hq.py serve [--port 8790] [--dev]  # --dev = no login, 127.0.0.1 only (local development)

Env: HQ_DB (default data/hq.sqlite) · GE_URL (default http://127.0.0.1:8787) · HQ_SELLING (0/1, default 0)
Nothing here spends money: "actions" (budget changes, launches) are recorded, wait out the cancel window and are
then marked executed by a no-op handler until real ad accounts are connected (later milestone, behind approvals).
"""
import argparse
import datetime as dt
import getpass
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

APP = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("HQ_DB", APP / "data" / "hq.sqlite"))
GE_URL = os.environ.get("GE_URL", "http://127.0.0.1:8787")
SELLING = os.environ.get("HQ_SELLING", "0") == "1"
BIND = os.environ.get("HQ_BIND", "127.0.0.1")
PUBLIC_URL = os.environ.get("HQ_PUBLIC_URL", "")
TG_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
TG_CHAT = os.environ.get("TG_CHAT", "")
LOGIN_FAILS = {}  # ip -> [timestamps]; 5 failures in 10 min = locked for 10 min
DIST = APP / "dist"
CATALOG = Path(__file__).resolve().parent / "catalog.json"
OWNER_WS = "adex"
MODES = ("manual", "assist", "autopilot")
SESSION_DAYS = 14

SCHEMA = """
CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, name TEXT, plan TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT, pw TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS memberships(user_id INTEGER, workspace_id TEXT, role TEXT, PRIMARY KEY(user_id, workspace_id));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER, workspace_id TEXT, expires REAL);
CREATE TABLE IF NOT EXISTS modules(id TEXT PRIMARY KEY, name TEXT, color TEXT, sellable INTEGER, owner_only INTEGER, loc TEXT);
CREATE TABLE IF NOT EXISTS entitlements(workspace_id TEXT, module_id TEXT, plan TEXT, status TEXT, renews_at TEXT,
  PRIMARY KEY(workspace_id, module_id));
CREATE TABLE IF NOT EXISTS settings(workspace_id TEXT, key TEXT, value TEXT, PRIMARY KEY(workspace_id, key));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, workspace_id TEXT, t TEXT, module TEXT, kind TEXT, text TEXT, sub TEXT);
CREATE TABLE IF NOT EXISTS actions(id INTEGER PRIMARY KEY, workspace_id TEXT, module TEXT, title TEXT, detail TEXT,
  money INTEGER, status TEXT, created TEXT, run_at REAL, payload TEXT, note TEXT, decided TEXT);
CREATE TABLE IF NOT EXISTS clients(id INTEGER PRIMARY KEY, workspace_id TEXT, name TEXT, industry TEXT, website TEXT,
  location TEXT, status TEXT, notes TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS services(workspace_id TEXT, sid TEXT, name TEXT, grp TEXT, unit TEXT, price INTEGER,
  engine TEXT, steps TEXT, PRIMARY KEY(workspace_id, sid));
CREATE TABLE IF NOT EXISTS packages(workspace_id TEXT, pid TEXT, name TEXT, tag TEXT, billing TEXT, price INTEGER,
  popular INTEGER, items TEXT, PRIMARY KEY(workspace_id, pid));
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, workspace_id TEXT, client_id INTEGER, kind TEXT, ref TEXT,
  lines TEXT, total INTEGER, status TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, workspace_id TEXT, client_id INTEGER, order_id INTEGER,
  sid TEXT, title TEXT, qty INTEGER, due TEXT, status TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS steps(id INTEGER PRIMARY KEY, project_id INTEGER, idx INTEGER, name TEXT, who TEXT,
  state TEXT, note TEXT, updated TEXT);
CREATE INDEX IF NOT EXISTS ev_ws ON events(workspace_id, id);
CREATE INDEX IF NOT EXISTS act_ws ON actions(workspace_id, status);
CREATE INDEX IF NOT EXISTS prj_ws ON projects(workspace_id);
"""

_local = threading.local()


def now():
    return dt.datetime.now().isoformat(timespec="seconds")


def db():
    c = getattr(_local, "c", None)
    if c is None:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        c = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA foreign_keys=ON")
        _local.c = c
    return c


def q(sql, *a):
    return [dict(r) for r in db().execute(sql, a).fetchall()]


def q1(sql, *a):
    r = db().execute(sql, a).fetchone()
    return dict(r) if r else None


def ex(sql, *a):
    return db().execute(sql, a).lastrowid


# ---------------------------------------------------------------- setup
def init_db(ws=OWNER_WS, name="Adex"):
    db().executescript(SCHEMA)
    cat = json.loads(CATALOG.read_text(encoding="utf-8"))
    for m in cat["modules"]:
        ex("INSERT OR IGNORE INTO modules VALUES(?,?,?,?,?,?)", m["id"], m["name"], m["color"], m["sellable"],
           m["owner_only"], m["where"])
    if not q1("SELECT id FROM workspaces WHERE id=?", ws):
        ex("INSERT INTO workspaces VALUES(?,?,?,?)", ws, name, "internal", now())
        for m in cat["modules"]:
            ex("INSERT OR IGNORE INTO entitlements VALUES(?,?,?,?,?)", ws, m["id"], "internal", "active", None)
        seed_catalog(ws, cat)
        set_setting(ws, "autopilot", {"stopped": False, "cancel_window_min": 15,
                                      "modules": {m["id"]: {"mode": "assist", "paused": False} for m in cat["modules"]}})
        event(ws, "adex", "done", "Workspace created", f"{name} · plan internal · selling off")


def seed_catalog(ws, cat):
    for s in cat["services"]:
        ex("INSERT OR IGNORE INTO services VALUES(?,?,?,?,?,?,?,?)", ws, s["sid"], s["name"], s["grp"], s["unit"],
           s["price"], s["engine"], json.dumps(s["steps"]))
    for p in cat["packages"]:
        ex("INSERT OR IGNORE INTO packages VALUES(?,?,?,?,?,?,?,?)", ws, p["pid"], p["name"], p["tag"], p["billing"],
           p["price"], p["popular"], json.dumps(p["items"]))


def hash_pw(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 240_000).hex()
    return f"pbkdf2${salt}${h}"


def check_pw(pw, stored):
    try:
        _, salt, h = stored.split("$")
    except (ValueError, AttributeError):
        return False
    return hmac.compare_digest(hash_pw(pw, salt).split("$")[2], h)


# ---------------------------------------------------------------- settings / events / entitlements
def get_setting(ws, key, default=None):
    r = q1("SELECT value FROM settings WHERE workspace_id=? AND key=?", ws, key)
    return json.loads(r["value"]) if r else default


def set_setting(ws, key, value):
    ex("INSERT INTO settings VALUES(?,?,?) ON CONFLICT(workspace_id,key) DO UPDATE SET value=excluded.value",
       ws, key, json.dumps(value))


def event(ws, module, kind, text, sub=""):
    ex("INSERT INTO events(workspace_id,t,module,kind,text,sub) VALUES(?,?,?,?,?,?)", ws, now(), module, kind, text, sub)


def notify(ws, text):
    """Phone alert for things that need Saurabh (owner workspace only). Silent if no bot is configured."""
    if not (TG_TOKEN and TG_CHAT) or ws != OWNER_WS:
        return

    def _send():
        try:
            body = json.dumps({"chat_id": TG_CHAT, "text": text + (f"\n{PUBLIC_URL}" if PUBLIC_URL else ""),
                               "disable_web_page_preview": True}).encode()
            req = urllib.request.Request(f"https://api.telegram.org/bot{TG_TOKEN}/sendMessage", data=body,
                                         headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=10).read()
        except Exception as e:  # never break the caller
            print("telegram:", e, file=sys.stderr)
    threading.Thread(target=_send, daemon=True).start()


def entitled(ws, module):
    r = q1("SELECT status FROM entitlements WHERE workspace_id=? AND module_id=?", ws, module)
    return bool(r and r["status"] in ("active", "trial"))


# ---------------------------------------------------------------- actions (cancel window + Stop all)
def create_action(ws, module, title, detail="", money=False, payload=None, needs_you=False):
    ap = get_setting(ws, "autopilot", {})
    mode = ap.get("modules", {}).get(module, {}).get("mode", "assist")
    win = int(ap.get("cancel_window_min", 15)) * 60
    status = "needs_you" if (needs_you or mode != "autopilot") else "pending"
    aid = ex("INSERT INTO actions(workspace_id,module,title,detail,money,status,created,run_at,payload) "
             "VALUES(?,?,?,?,?,?,?,?,?)", ws, module, title, detail, int(money), status, now(),
             time.time() + win if status == "pending" else None, json.dumps(payload or {}))
    event(ws, module, "auto" if status == "pending" else "blocked",
          f"{'Queued' if status == 'pending' else 'Needs you'}: {title}", detail)
    if status == "needs_you" or money:
        notify(ws, f"Adex HQ · {'Needs you' if status == 'needs_you' else f'Runs in {win // 60} min unless you cancel'}: "
                   f"{title}" + (f"\n{detail}" if detail else ""))
    return aid


def decide_action(ws, aid, decision, note=""):
    a = q1("SELECT * FROM actions WHERE id=? AND workspace_id=?", aid, ws)
    if not a or a["status"] not in ("pending", "needs_you"):
        return False
    if decision == "cancel":
        ex("UPDATE actions SET status='cancelled', decided=?, note=? WHERE id=?", now(), note, aid)
        event(ws, a["module"], "blocked", f"You cancelled: {a['title']}", note)
    elif decision == "approve":
        if a["money"] and len(note.split()) < 2:
            raise ValueError("money actions need your own words in the note")
        ex("UPDATE actions SET status='executed', decided=?, note=? WHERE id=?", now(), note, aid)
        run_handler(ws, a)
        event(ws, a["module"], "done", f"Approved: {a['title']}", note)
    else:
        raise ValueError("decision must be approve or cancel")
    return True


def run_handler(ws, a):
    """Real executors (Meta / Google APIs) plug in here per module in a later milestone. Today: record only."""
    return True


def scheduler(stop_evt):
    while not stop_evt.wait(3):
        try:
            for ws in [r["id"] for r in q("SELECT id FROM workspaces")]:
                ap = get_setting(ws, "autopilot", {})
                if ap.get("stopped"):
                    continue
                for a in q("SELECT * FROM actions WHERE workspace_id=? AND status='pending' AND run_at<=?", ws, time.time()):
                    if ap.get("modules", {}).get(a["module"], {}).get("paused"):
                        continue
                    ex("UPDATE actions SET status='executed', decided=? WHERE id=?", now(), a["id"])
                    run_handler(ws, a)
                    event(ws, a["module"], "done", f"Done (cancel window passed): {a['title']}", a["detail"])
        except Exception as e:  # never let the loop die
            print("scheduler:", e, file=sys.stderr)


# ---------------------------------------------------------------- Growth Engine sync (stage changes → feed)
def ge_get(path, timeout=4):
    with urllib.request.urlopen(GE_URL + path, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def ge_sync(stop_evt):
    while not stop_evt.wait(15):
        try:
            prods = ge_get("/api/products")
        except (urllib.error.URLError, OSError, ValueError):
            continue
        for ws in [r["id"] for r in q("SELECT id FROM workspaces")]:
            if not entitled(ws, "ge"):
                continue
            last = get_setting(ws, "ge_last", {})
            for p in prods:
                for st, val in p["stages"].items():
                    old = last.get(p["slug"], {}).get(st)
                    if old and old != val and val in ("done", "failed"):
                        event(ws, "ge", "done" if val == "done" else "alert", f"{p['name']}: {st} {val}")
                        if val == "failed" or (st == "leads" and val == "done"):
                            notify(ws, f"Adex HQ · Growth Engine: {p['name']} {st} {val}")
                last[p["slug"]] = p["stages"]
            set_setting(ws, "ge_last", last)


# ---------------------------------------------------------------- agency
def catalog(ws):
    sv = q("SELECT * FROM services WHERE workspace_id=? ORDER BY rowid", ws)
    for s in sv:
        s["steps"] = json.loads(s["steps"])
    pk = q("SELECT * FROM packages WHERE workspace_id=? ORDER BY rowid", ws)
    for p in pk:
        p["items"] = json.loads(p["items"])
    return {"services": sv, "packages": pk}


def create_order(ws, b):
    """Package or single jobs → order → one project per service line, with that service's workflow steps."""
    cid = int(b.get("client_id") or 0)
    if not q1("SELECT id FROM clients WHERE id=? AND workspace_id=?", cid, ws):
        raise ValueError("pick a client")
    svc = {s["sid"]: s for s in catalog(ws)["services"]}
    if b.get("package"):
        p = q1("SELECT * FROM packages WHERE workspace_id=? AND pid=?", ws, b["package"])
        if not p:
            raise ValueError("unknown package")
        lines = [{"sid": sid, "qty": qty, "label": label} for sid, qty, label in json.loads(p["items"])]
        kind, ref, total = "package", p["pid"], p["price"]
    else:
        lines = [{"sid": x["sid"], "qty": int(x.get("qty") or 1), "label": str(x.get("qty") or 1)}
                 for x in b.get("lines") or [] if int(x.get("qty") or 0) > 0]
        if not lines:
            raise ValueError("add at least one service")
        kind, ref = "single", ""
        total = sum(svc[x["sid"]]["price"] * x["qty"] for x in lines if x["sid"] in svc)
    for x in lines:
        if x["sid"] not in svc:
            raise ValueError(f"unknown service {x['sid']}")
    oid = ex("INSERT INTO orders(workspace_id,client_id,kind,ref,lines,total,status,created) VALUES(?,?,?,?,?,?,?,?)",
             ws, cid, kind, ref, json.dumps(lines), total, "quote" if b.get("quote_only") else "active", now())
    client = q1("SELECT name FROM clients WHERE id=?", cid)["name"]
    pids = []
    for x in lines:
        s = svc[x["sid"]]
        title = s["name"] + (f" × {x['label']}" if x["label"] not in ("1", "") else "")
        pid = ex("INSERT INTO projects(workspace_id,client_id,order_id,sid,title,qty,due,status,created) "
                 "VALUES(?,?,?,?,?,?,?,?,?)", ws, cid, oid, s["sid"], title, x["qty"], b.get("due") or "", "active", now())
        for i, (name, who) in enumerate(s["steps"]):
            ex("INSERT INTO steps(project_id,idx,name,who,state,note,updated) VALUES(?,?,?,?,?,?,?)",
               pid, i, name, who, "now" if i == 0 else "todo", "", now())
        pids.append(pid)
    event(ws, "adex", "done", f"New order: {client}", f"{kind} {ref} · {len(pids)} projects · ₹{total:,}")
    return {"order_id": oid, "projects": pids, "total": total}


def project_rows(ws, pid=None):
    sql = ("SELECT p.*, c.name AS client, c.location, c.industry FROM projects p JOIN clients c ON c.id=p.client_id "
           "WHERE p.workspace_id=?" + (" AND p.id=?" if pid else "") + " ORDER BY p.id DESC")
    rows = q(sql, ws, pid) if pid else q(sql, ws)
    for r in rows:
        r["steps"] = q("SELECT * FROM steps WHERE project_id=? ORDER BY idx", r["id"])
    return rows


def update_step(ws, step_id, state, note=""):
    s = q1("SELECT s.*, p.workspace_id, p.title, p.id AS pid FROM steps s JOIN projects p ON p.id=s.project_id "
           "WHERE s.id=?", step_id)
    if not s or s["workspace_id"] != ws:
        raise LookupError("no such step")
    if state not in ("done", "now", "todo", "wait"):
        raise ValueError("bad state")
    ex("UPDATE steps SET state=?, note=COALESCE(NULLIF(?, ''), note), updated=? WHERE id=?", state, note, now(), step_id)
    if state == "done":
        nxt = q1("SELECT id FROM steps WHERE project_id=? AND idx>? AND state='todo' ORDER BY idx LIMIT 1",
                 s["pid"], s["idx"])
        if nxt:
            ex("UPDATE steps SET state='now', updated=? WHERE id=?", now(), nxt["id"])
        else:
            ex("UPDATE projects SET status='done' WHERE id=?", s["pid"])
        event(ws, "adex", "done", f"{s['title']}: {s['name']} done", note)


# ---------------------------------------------------------------- tower
def tower(ws):
    ap = get_setting(ws, "autopilot", {})
    needs = [dict(a, type="action") for a in q("SELECT * FROM actions WHERE workspace_id=? AND status='needs_you' "
                                                  "ORDER BY id DESC", ws)]
    for st in q("SELECT s.*, p.title, p.id AS pid, c.name AS client FROM steps s JOIN projects p ON p.id=s.project_id "
                "JOIN clients c ON c.id=p.client_id WHERE p.workspace_id=? AND s.state='now' AND s.who='you' "
                "AND p.status='active' ORDER BY p.id DESC", ws):
        needs.append({"type": "step", "id": st["id"], "module": "adex", "title": f"{st['client']}: {st['name']}",
                      "detail": st["title"], "project_id": st["pid"]})
    pending = q("SELECT * FROM actions WHERE workspace_id=? AND status='pending' ORDER BY run_at", ws)
    for a in pending:
        a["left"] = max(0, int(a["run_at"] - time.time()))
    projects = q("SELECT status, COUNT(*) n FROM projects WHERE workspace_id=? GROUP BY status", ws)
    clients = q1("SELECT COUNT(*) n FROM clients WHERE workspace_id=?", ws)["n"]
    try:
        ge = ge_get("/api/products", timeout=2)
        ge_up = True
    except (urllib.error.URLError, OSError, ValueError):
        ge, ge_up = [], False
    return {"autopilot": ap, "needs": needs, "pending": pending,
            "feed": q("SELECT * FROM events WHERE workspace_id=? ORDER BY id DESC LIMIT 60", ws),
            "kpi": {"clients": clients, "projects": {r["status"]: r["n"] for r in projects},
                    "ge_products": len(ge), "ge_running": sum(1 for p in ge if "running" in p["stages"].values()),
                    "needs": len(needs), "pending": len(pending)},
            "ge_up": ge_up}


# ---------------------------------------------------------------- HTTP
class H(BaseHTTPRequestHandler):
    dev = False
    server_version = "AdexHQ"
    sys_version = ""

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if not isinstance(body, (bytes, bytearray)):
            body = json.dumps(body, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 2_000_000:
            raise ValueError("too big")
        return json.loads(self.rfile.read(n) or b"{}")

    def session(self):
        if self.dev:
            u = q1("SELECT * FROM users ORDER BY id LIMIT 1") or {"id": 0, "email": "dev@local", "name": "Owner (dev)"}
            return {"user": u, "ws": OWNER_WS, "role": "owner"}
        c = SimpleCookie(self.headers.get("Cookie") or "")
        tok = c["hq"].value if "hq" in c else ""
        s = q1("SELECT * FROM sessions WHERE token=? AND expires>?", tok, time.time()) if tok else None
        if not s:
            return None
        u = q1("SELECT id,email,name FROM users WHERE id=?", s["user_id"])
        m = q1("SELECT role FROM memberships WHERE user_id=? AND workspace_id=?", s["user_id"], s["workspace_id"])
        return {"user": u, "ws": s["workspace_id"], "role": m["role"] if m else "member", "token": tok}

    def same_origin(self):
        o = self.headers.get("Origin")
        return not o or urlparse(o).netloc == self.headers.get("Host")

    # ------------------------------------------------------------ routing
    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def route(self, method):
        path = unquote(urlparse(self.path).path)
        parts = [p for p in path.split("/") if p]
        try:
            if not parts or parts[0] != "api":
                return self.static(path)
            if parts[1:] == ["login"] and method == "POST":
                return self.login()
            if parts[1:] == ["health"]:
                return self.send(200, {"ok": True})
            if method == "POST" and not self.same_origin():
                return self.send(403, {"error": "cross-origin"})
            s = self.session()
            if not s:
                return self.send(401, {"error": "login"})
            return self.api(method, parts[1:], s)
        except (ValueError, KeyError) as e:
            return self.send(400, {"error": str(e)})
        except LookupError as e:
            return self.send(404, {"error": str(e)})
        except Exception as e:  # pragma: no cover
            print("ERR", path, repr(e), file=sys.stderr)
            return self.send(500, {"error": "server error"})

    def client_ip(self):
        xf = self.headers.get("X-Forwarded-For", "")
        return xf.split(",")[0].strip() if xf and BIND != "127.0.0.1" else self.client_address[0]

    def login(self):
        b = self.body()
        ip = self.client_ip()
        recent = [t for t in LOGIN_FAILS.get(ip, []) if t > time.time() - 600]
        if len(recent) >= 5:
            return self.send(429, {"error": "too many attempts, try again in 10 minutes"})
        u = q1("SELECT * FROM users WHERE email=?", (b.get("email") or "").strip().lower())
        time.sleep(0.3)
        if not u or not check_pw(b.get("password") or "", u["pw"]):
            LOGIN_FAILS[ip] = recent + [time.time()]
            if len(LOGIN_FAILS[ip]) == 5:
                notify(OWNER_WS, f"Adex HQ · 5 failed logins from {ip} (locked 10 min)")
            return self.send(401, {"error": "wrong email or password"})
        LOGIN_FAILS.pop(ip, None)
        m = q1("SELECT workspace_id FROM memberships WHERE user_id=? ORDER BY rowid LIMIT 1", u["id"])
        tok = secrets.token_urlsafe(32)
        ex("INSERT INTO sessions VALUES(?,?,?,?)", tok, u["id"], m["workspace_id"], time.time() + SESSION_DAYS * 86400)
        secure = "; Secure" if (self.headers.get("X-Forwarded-Proto") == "https" or PUBLIC_URL.startswith("https")) else ""
        return self.send(200, {"ok": True}, extra={
            "Set-Cookie": f"hq={tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_DAYS * 86400}{secure}"})

    def api(self, method, p, s):
        ws = s["ws"]
        b = self.body() if method == "POST" else {}
        if p == ["logout"] and method == "POST":
            ex("DELETE FROM sessions WHERE token=?", s.get("token", ""))
            return self.send(200, {"ok": True}, extra={"Set-Cookie": "hq=; Max-Age=0; Path=/"})
        if p == ["me"]:
            mods = q("SELECT m.*, e.plan, e.status FROM modules m JOIN entitlements e ON e.module_id=m.id "
                     "WHERE e.workspace_id=? AND e.status IN ('active','trial') ORDER BY m.rowid", ws)
            w = q1("SELECT * FROM workspaces WHERE id=?", ws)
            return self.send(200, {"user": s["user"], "role": s["role"], "workspace": w, "modules": mods,
                                   "selling": SELLING, "dev": self.dev})
        if p == ["tower"]:
            return self.send(200, tower(ws))
        if p == ["feed"]:
            return self.send(200, q("SELECT * FROM events WHERE workspace_id=? ORDER BY id DESC LIMIT 200", ws))
        if p == ["autopilot"]:
            ap = get_setting(ws, "autopilot", {})
            if method == "POST":
                if "stopped" in b:
                    ap["stopped"] = bool(b["stopped"])
                    event(ws, "adex", "alert", "Stop all" if ap["stopped"] else "Autopilot resumed")
                    notify(ws, "Adex HQ · STOP ALL pressed" if ap["stopped"] else "Adex HQ · autopilot resumed")
                if "cancel_window_min" in b:
                    ap["cancel_window_min"] = max(1, min(240, int(b["cancel_window_min"])))
                if b.get("module"):
                    m = ap.setdefault("modules", {}).setdefault(b["module"], {"mode": "assist", "paused": False})
                    if not entitled(ws, b["module"]):
                        return self.send(403, {"error": "module not in your plan"})
                    if b.get("mode") in MODES:
                        m["mode"] = b["mode"]
                        event(ws, b["module"], "auto", f"Mode → {b['mode']}")
                    if "paused" in b:
                        m["paused"] = bool(b["paused"])
                        event(ws, b["module"], "alert", "Paused" if m["paused"] else "Resumed")
                set_setting(ws, "autopilot", ap)
            return self.send(200, ap)
        if p == ["actions"] and method == "POST":
            if not entitled(ws, b.get("module", "")):
                return self.send(403, {"error": "module not in your plan"})
            aid = create_action(ws, b["module"], b["title"], b.get("detail", ""), bool(b.get("money")),
                                b.get("payload"), bool(b.get("needs_you")))
            return self.send(200, {"id": aid})
        if len(p) == 3 and p[0] == "actions" and method == "POST":
            ok = decide_action(ws, int(p[1]), p[2], (b.get("note") or "").strip())
            return self.send(200 if ok else 409, {"ok": ok})
        if p and p[0] == "agency":
            if not entitled(ws, "adex"):
                return self.send(403, {"error": "module not in your plan"})
            return self.agency(method, p[1:], b, ws)
        if p and p[0] in ("ge", "gefile"):
            if not entitled(ws, "ge"):
                return self.send(403, {"error": "module not in your plan"})
            if p[0] == "gefile":  # /api/gefile/report/<slug> or /api/gefile/p/<slug>/out/...
                return self.ge_raw("/" + "/".join(p[1:]))
            return self.ge_proxy(method, p[1:], b)
        return self.send(404, {"error": "not found"})

    def agency(self, method, p, b, ws):
        if p == ["catalog"]:
            return self.send(200, catalog(ws))
        if p == ["clients"]:
            if method == "POST":
                name = (b.get("name") or "").strip()
                if not name:
                    raise ValueError("client name required")
                cid = ex("INSERT INTO clients(workspace_id,name,industry,website,location,status,notes,created) "
                         "VALUES(?,?,?,?,?,?,?,?)", ws, name, b.get("industry", ""), b.get("website", ""),
                         b.get("location", ""), b.get("status") or "active", b.get("notes", ""), now())
                event(ws, "adex", "done", f"New client: {name}", b.get("industry", ""))
                return self.send(200, {"id": cid})
            rows = q("SELECT c.*, (SELECT COUNT(*) FROM projects p WHERE p.client_id=c.id AND p.status='active') "
                     "AS active_projects, (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.client_id=c.id AND "
                     "o.status='active') AS order_total FROM clients c WHERE c.workspace_id=? ORDER BY c.id DESC", ws)
            return self.send(200, rows)
        if p == ["orders"] and method == "POST":
            return self.send(200, create_order(ws, b))
        if p == ["projects"]:
            return self.send(200, project_rows(ws))
        if len(p) == 2 and p[0] == "projects":
            r = project_rows(ws, int(p[1]))
            return self.send(200, r[0]) if r else self.send(404, {"error": "not found"})
        if len(p) == 2 and p[0] == "steps" and method == "POST":
            update_step(ws, int(p[1]), b.get("state", "done"), (b.get("note") or "").strip())
            return self.send(200, {"ok": True})
        return self.send(404, {"error": "not found"})

    def ge_proxy(self, method, p, b):
        """Growth Engine runs on the same PC (python growth-engine/ge.py serve). Workspace check done above."""
        url = GE_URL + "/api/" + "/".join(p)
        data = json.dumps(b).encode() if method == "POST" else None
        req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return self.send(r.status, r.read(), r.headers.get("Content-Type", "application/json"))
        except urllib.error.HTTPError as e:
            return self.send(e.code, e.read())
        except (urllib.error.URLError, OSError):
            return self.send(503, {"error": "Growth Engine is not running (python growth-engine/ge.py serve)"})

    def ge_raw(self, path):
        if not re.fullmatch(r"/(report/[a-z0-9-]+|p/[a-z0-9-]+/out/[\w./-]+)", path) or ".." in path:
            return self.send(404, {"error": "not found"})
        try:
            with urllib.request.urlopen(GE_URL + path, timeout=15) as r:
                ctype = r.headers.get("Content-Type", "text/plain")
                extra = {"Content-Security-Policy": "sandbox allow-scripts"} if "html" in ctype else None
                return self.send(r.status, r.read(), ctype, extra)
        except urllib.error.HTTPError as e:
            return self.send(e.code, e.read())
        except (urllib.error.URLError, OSError):
            return self.send(503, {"error": "Growth Engine is not running"})

    def static(self, path):
        if not DIST.exists():
            return self.send(404, b"build the UI first: npm run build (or use npm run dev)", "text/plain")
        f = (DIST / path.lstrip("/")).resolve()
        if not (DIST.resolve() in f.parents and f.is_file()):
            f = DIST / "index.html"
        ctype = "application/manifest+json" if f.suffix == ".webmanifest" else (mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        if f.suffix in (".js", ".css", ".html") and "charset" not in ctype:
            ctype += "; charset=utf-8"
        return self.send(200, f.read_bytes(), ctype)


def serve(port, dev):
    init_db()
    H.dev = dev
    stop = threading.Event()
    threading.Thread(target=scheduler, args=(stop,), daemon=True).start()
    threading.Thread(target=ge_sync, args=(stop,), daemon=True).start()
    if dev and BIND != "127.0.0.1":
        raise SystemExit("--dev (no login) is only allowed on 127.0.0.1")
    srv = ThreadingHTTPServer((BIND, port), H)
    print(f"Adex HQ core → http://{BIND}:{port}{'  (DEV: no login, local only)' if dev else ''}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        stop.set()


def main():
    ap = argparse.ArgumentParser(description="Adex HQ core")
    sp = ap.add_subparsers(dest="cmd", required=True)
    sp.add_parser("init")
    p = sp.add_parser("set-password")
    p.add_argument("--email", required=True)
    p.add_argument("--name", default="Saurabh")
    p = sp.add_parser("serve")
    p.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8790)))
    p.add_argument("--dev", action="store_true")
    a = ap.parse_args()
    if a.cmd == "init":
        init_db()
        print(f"ready: {DB_PATH}")
    elif a.cmd == "set-password":
        init_db()
        pw = getpass.getpass("New password (min 10 chars): ")
        if len(pw) < 10 or pw != getpass.getpass("Again: "):
            raise SystemExit("passwords must match and be at least 10 characters")
        email = a.email.strip().lower()
        u = q1("SELECT id FROM users WHERE email=?", email)
        if u:
            ex("UPDATE users SET pw=? WHERE id=?", hash_pw(pw), u["id"])
            uid = u["id"]
        else:
            uid = ex("INSERT INTO users(email,name,pw,created) VALUES(?,?,?,?)", email, a.name, hash_pw(pw), now())
        ex("INSERT OR IGNORE INTO memberships VALUES(?,?,?)", uid, OWNER_WS, "owner")
        ex("DELETE FROM sessions WHERE user_id=?", uid)
        print(f"login ready for {email} (workspace {OWNER_WS}, owner)")
    else:
        serve(a.port, a.dev)


if __name__ == "__main__":
    main()
