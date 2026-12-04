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
import shutil
import sqlite3
import subprocess
import sys
import tempfile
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
FILES = Path(os.environ.get("HQ_FILES", DB_PATH.parent / "files"))
JOB_KINDS = {  # the ONLY things a Studio Worker will ever run (fixed commands live in the worker, not here)
    "precheck": "Precheck (layout / safe zones / sync)",
    "proofs": "Proof stills (sheet.jpg)",
    "render_draft": "Draft render",
    "render_final": "Final render + mix + mux → versions/vN",
    "review_pack": "Review pack for the reviewer model",
    "edit_session": "Headless edit (Claude Code) → draft",
}
# ---- engine steps (M2b): who=engine steps run here on the VPS through headless `claude -p` (subscription) or the
# Growth Engine. kind: draft / draft:opus (Claude writes the deliverable) · ge:<stage> (Growth Engine) · manual
# (needs connected accounts, M5 — done by hand for now). They only write drafts: nothing spends, posts or messages.
CLAUDE_CMD = json.loads(os.environ["HQ_CLAUDE_CMD"]) if os.environ.get("HQ_CLAUDE_CMD") else None
GE_DIR = Path(os.environ.get("HQ_GE_DIR", Path(__file__).resolve().parent.parent.parent / "growth-engine"))
ENGINE_TIMEOUT = int(os.environ.get("HQ_ENGINE_TIMEOUT", 1800))
ENGINE_PAR = max(1, int(os.environ.get("HQ_ENGINE_PAR", 2)))
ENGINE_PROMPT = Path(__file__).resolve().parent / "prompts" / "engine.md"
ENGINE_TOOLS = "Read,Glob,Grep,WebSearch,WebFetch"
GE_STAGES = ["classify", "brief", "market", "funnel", "ads", "landing", "leads"]
RUNNING = {}  # run_id -> {"proc": Popen | None, "kill": Event}
RUN_LOCK = threading.Lock()
STEP_LOCK = threading.RLock()  # step changes come from HTTP threads, the engine and the worker API
WORKER_ONLINE_S = 40
MAX_UPLOAD = 200 * 1024 * 1024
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
CREATE TABLE IF NOT EXISTS workers(id INTEGER PRIMARY KEY, workspace_id TEXT, name TEXT, token_hash TEXT UNIQUE,
  last_seen REAL, info TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, workspace_id TEXT, project_id INTEGER, kind TEXT, status TEXT,
  params TEXT, progress INTEGER, message TEXT, worker TEXT, created TEXT, started TEXT, ended TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, workspace_id TEXT, step_id INTEGER, project_id INTEGER, kind TEXT,
  status TEXT, note TEXT, redo INTEGER, created TEXT, started TEXT, ended TEXT, out TEXT, error TEXT, usd REAL, secs INTEGER);
CREATE INDEX IF NOT EXISTS run_step ON runs(step_id, status);
CREATE INDEX IF NOT EXISTS ev_ws ON events(workspace_id, id);
CREATE INDEX IF NOT EXISTS job_ws ON jobs(workspace_id, status);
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


def exn(sql, *a):
    """Like ex() but returns the number of changed rows (for compare-and-set updates)."""
    return db().execute(sql, a).rowcount


# ---------------------------------------------------------------- setup
def migrate():
    cols = [r["name"] for r in q("PRAGMA table_info(projects)")]
    if "rs_path" not in cols:
        ex("ALTER TABLE projects ADD COLUMN rs_path TEXT DEFAULT ''")
    ex("UPDATE modules SET loc='VPS' WHERE id IN ('ge','adex') AND loc!='VPS'")  # both run on the VPS since 3 Dec
    if "kind" not in [r["name"] for r in q("PRAGMA table_info(steps)")]:
        ex("ALTER TABLE steps ADD COLUMN kind TEXT DEFAULT ''")
    if "ge_slug" not in [r["name"] for r in q("PRAGMA table_info(clients)")]:
        ex("ALTER TABLE clients ADD COLUMN ge_slug TEXT DEFAULT ''")
    # M2b: catalog steps carry an engine kind → refresh every workspace's service workflows + backfill open steps
    cat = json.loads(CATALOG.read_text(encoding="utf-8"))
    kinds = {(s["sid"], st[0]): (st[2] if len(st) > 2 else "") for s in cat["services"] for st in s["steps"]}
    for w in q("SELECT id FROM workspaces"):
        for s in cat["services"]:
            ex("UPDATE services SET steps=? WHERE workspace_id=? AND sid=?", json.dumps(s["steps"]), w["id"], s["sid"])
    for st in q("SELECT s.id, s.name, p.sid FROM steps s JOIN projects p ON p.id=s.project_id "
                "WHERE s.who='engine' AND (s.kind IS NULL OR s.kind='')"):
        ex("UPDATE steps SET kind=? WHERE id=?", kinds.get((st["sid"], st["name"])) or "draft", st["id"])


def init_db(ws=OWNER_WS, name="Adex"):
    db().executescript(SCHEMA)
    migrate()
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


def rewindow(ws, ap, module=None):
    """After Stop all / pause ends, queued actions must not fire at once: give them a fresh cancel window."""
    win = int(ap.get("cancel_window_min", 15)) * 60
    sql = "UPDATE actions SET run_at=? WHERE workspace_id=? AND status='pending' AND run_at<?"
    args = [time.time() + win, ws, time.time() + win]
    if module:
        sql += " AND module=?"
        args.append(module)
    db().execute(sql, args)


def decide_action(ws, aid, decision, note=""):
    a = q1("SELECT * FROM actions WHERE id=? AND workspace_id=?", aid, ws)
    if not a or a["status"] not in ("pending", "needs_you"):
        return False
    if decision == "cancel":
        ex("UPDATE actions SET status='cancelled', decided=?, note=? WHERE id=?", now(), note, aid)
        event(ws, a["module"], "blocked", f"You {'rejected' if a['status'] == 'needs_you' else 'cancelled'}: {a['title']}", note)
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
    """Executes an approved / due action. PC jobs are queued here; ad-account executors plug in later (M5)."""
    payload = json.loads(a.get("payload") or "{}")
    if payload.get("queue_job"):
        j = payload["queue_job"]
        if j["kind"] == "edit_session" and not edit_step_now(int(j["project_id"])):
            event(ws, "rs", "blocked", "Headless edit skipped — the Edit step is not current any more", a["title"])
            return True
        queue_job(ws, int(j["project_id"]), j["kind"], j.get("params"))
    return True


def edit_step_now(pid):
    st = q1("SELECT * FROM steps WHERE project_id=? AND state='now'", pid)
    return st if st and st["who"] == "pc" and st["name"].lower().startswith("edit") else None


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
        for i, st in enumerate(s["steps"]):
            name, who, kind = st[0], st[1], (st[2] if len(st) > 2 else ("draft" if st[1] == "engine" else ""))
            ex("INSERT INTO steps(project_id,idx,name,who,state,note,updated,kind) VALUES(?,?,?,?,?,?,?,?)",
               pid, i, name, who, "now" if i == 0 else "todo", "", now(), kind)
        pids.append(pid)
    event(ws, "adex", "done", f"New order: {client}", f"{kind} {ref} · {len(pids)} projects · ₹{total:,}")
    return {"order_id": oid, "projects": pids, "total": total}


def project_rows(ws, pid=None):
    sql = ("SELECT p.*, c.name AS client, c.location, c.industry FROM projects p JOIN clients c ON c.id=p.client_id "
           "WHERE p.workspace_id=?" + (" AND p.id=?" if pid else "") + " ORDER BY p.id DESC")
    rows = q(sql, ws, pid) if pid else q(sql, ws)
    for r in rows:
        r["steps"] = q("SELECT * FROM steps WHERE project_id=? ORDER BY idx", r["id"])
        for st in r["steps"]:
            st["run"] = q1("SELECT id,status,error,ended,usd,secs,redo,note,out FROM runs WHERE step_id=? "
                           "ORDER BY id DESC LIMIT 1", st["id"]) if st["who"] == "engine" else None
            if st["run"]:
                st["run"]["has_out"] = bool(st["run"].pop("out"))
            st["draft"] = q1("SELECT id,ended,secs FROM runs WHERE step_id=? AND status='done' AND out IS NOT NULL "
                             "ORDER BY id DESC LIMIT 1", st["id"]) if st["who"] == "engine" else None
    return rows


def update_step(ws, step_id, state, note=""):
    with STEP_LOCK:
        return _update_step(ws, step_id, state, note)


def withdraw_edit_offers(ws, pid, why):
    payload = json.dumps({"queue_job": {"project_id": pid, "kind": "edit_session"}})
    n = exn("UPDATE actions SET status='cancelled', decided=?, note=? WHERE workspace_id=? AND payload=? "
            "AND status IN ('pending','needs_you')", now(), why, ws, payload)
    if n:
        event(ws, "rs", "blocked", "Headless edit offer withdrawn", why)


def _update_step(ws, step_id, state, note=""):
    s = q1("SELECT s.*, p.workspace_id, p.title, p.id AS pid FROM steps s JOIN projects p ON p.id=s.project_id "
           "WHERE s.id=?", step_id)
    if not s or s["workspace_id"] != ws:
        raise LookupError("no such step")
    if state not in ("done", "now", "todo", "wait"):
        raise ValueError("bad state")
    if state == "done" and s["state"] != "now":
        raise ValueError("this step is not the current one any more — refresh")
    if state == "done" and s["who"] == "you" and "approv" in s["name"].lower() and len(note.split()) < 2:
        raise ValueError("approvals need your own words in the note (2+ words)")
    ex("UPDATE steps SET state=?, note=COALESCE(NULLIF(?, ''), note), updated=? WHERE id=?", state, note, now(), step_id)
    if state == "done":
        nxt = q1("SELECT id FROM steps WHERE project_id=? AND idx>? AND state='todo' ORDER BY idx LIMIT 1",
                 s["pid"], s["idx"])
        if nxt:
            ex("UPDATE steps SET state='now', updated=? WHERE id=?", now(), nxt["id"])
            offer_edit_session(ws, s["pid"])
        else:
            ex("UPDATE projects SET status='done' WHERE id=?", s["pid"])
        event(ws, "adex", "done", f"{s['title']}: {s['name']} done", note)
        if s["who"] == "pc":
            withdraw_edit_offers(ws, s["pid"], f"{s['name']} is done")
        prj = q1("SELECT rs_path FROM projects WHERE id=?", s["pid"])
        if s["who"] == "pc" and s["name"].lower().startswith("edit") and prj and prj["rs_path"]:
            queue_job(ws, s["pid"], "proofs", note="edit marked done")


# ---------------------------------------------------------------- engine steps (M2b)
def claude_cmd():
    if CLAUDE_CMD:
        return list(CLAUDE_CMD)
    return [shutil.which("claude") or str(Path.home() / ".local" / "bin" / "claude")]


def queue_run(ws, step_id, note="", auto=False):
    s = q1("SELECT s.*, p.workspace_id, p.title, p.status AS pstatus FROM steps s JOIN projects p ON p.id=s.project_id "
           "WHERE s.id=?", step_id)
    if not s or s["workspace_id"] != ws:
        raise LookupError("no such step")
    kind = s.get("kind") or ""
    if s["who"] != "engine" or not kind.startswith(("draft", "ge:")):
        raise ValueError("this step is not run by the engine (do it by hand and mark it done)")
    if s["state"] not in ("now", "done"):
        raise ValueError("this step has not started yet")
    with RUN_LOCK:
        if q1("SELECT id FROM runs WHERE step_id=? AND status IN ('queued','running')", step_id):
            raise ValueError("the engine is already on this step")
        redo = int(s["state"] == "done")
        rid = ex("INSERT INTO runs(workspace_id,step_id,project_id,kind,status,note,redo,created) VALUES(?,?,?,?,?,?,?,?)",
                 ws, step_id, s["project_id"], kind, "queued", note[:2000], redo, now())
    event(ws, "adex", "auto", f"Engine {'redo' if redo else 'started' if auto else 'queued'}: {s['name']}", s["title"])
    return rid


def engine_held(ws):
    ap = get_setting(ws, "autopilot", {})
    m = ap.get("modules", {}).get("adex", {})
    return bool(ap.get("stopped") or m.get("paused") or not entitled(ws, "adex")), m.get("mode", "assist")


def kill_tree(p):
    """claude starts child processes: kill its whole group (POSIX) / tree (Windows)."""
    if p.poll() is not None:
        return
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], capture_output=True, timeout=20)
        else:
            import signal
            os.killpg(os.getpgid(p.pid), signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        try:
            p.kill()
        except OSError:
            pass


def _kill_proc(rid):
    with RUN_LOCK:
        ctl = RUNNING.get(rid)
    if ctl:
        ctl["kill"].set()
        p = ctl.get("proc")
        if p:
            kill_tree(p)


def kill_run(rid, why="stopped from HQ"):
    """You pressed Stop on this step: it ends as cancelled (Retry starts it again)."""
    with RUN_LOCK:
        ex("UPDATE runs SET status='cancelled', ended=?, error=? WHERE id=? AND status IN ('queued','running')",
           now(), why, rid)
    _kill_proc(rid)


def hold_run(rid):
    """Stop all / Adex paused: the running step is killed and goes back to the queue — it restarts after resume."""
    with RUN_LOCK:
        ex("UPDATE runs SET status='queued', started=NULL WHERE id=? AND status='running'", rid)
    _kill_proc(rid)


def engine_tick():
    for ws in [r["id"] for r in q("SELECT id FROM workspaces")]:
        held, mode = engine_held(ws)
        if held:
            running = q("SELECT id FROM runs WHERE workspace_id=? AND status='running'", ws)
            for r in running:
                hold_run(r["id"])
            if running:
                event(ws, "adex", "blocked", f"Engine held ({len(running)} step{'s' if len(running) > 1 else ''})",
                      "Stop all / Adex paused — restarts when you resume")
            continue
        if mode == "manual":
            continue
        # every engine step gets ONE automatic run; after a failure or a cancel you press Retry
        for st in q("SELECT s.id FROM steps s JOIN projects p ON p.id=s.project_id WHERE p.workspace_id=? "
                    "AND p.status='active' AND s.state='now' AND s.who='engine' "
                    "AND (s.kind LIKE 'draft%' OR s.kind LIKE 'ge:%') "
                    "AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.step_id=s.id AND r.redo=0)", ws):
            try:
                queue_run(ws, st["id"], auto=True)
            except (ValueError, LookupError):
                pass


def engine_loop(stop_evt):
    while not stop_evt.wait(4):
        try:
            engine_tick()
        except Exception as e:  # never let the loop die
            print("engine:", e, file=sys.stderr)


def claim_run():
    with RUN_LOCK:
        for r in q("SELECT * FROM runs WHERE status='queued' ORDER BY id"):
            if r["id"] in RUNNING or engine_held(r["workspace_id"])[0]:  # held run whose old attempt still unwinds
                continue
            if not exn("UPDATE runs SET status='running', started=? WHERE id=? AND status='queued'", now(), r["id"]):
                continue
            RUNNING[r["id"]] = {"proc": None, "kill": threading.Event()}
            return r
    return None


def engine_worker(stop_evt):
    while not stop_evt.wait(2):
        try:
            r = claim_run()
        except Exception as e:
            print("engine claim:", e, file=sys.stderr)
            continue
        if r:
            execute_run(r)


def execute_run(r):
    ctl = RUNNING.setdefault(r["id"], {"proc": None, "kill": threading.Event()})
    t0 = time.time()
    try:
        text, usd = (run_ge if r["kind"].startswith("ge:") else run_draft)(r, ctl)
        if ctl["kill"].is_set():
            raise InterruptedError("stopped from HQ")
        run_done(r, text, usd, int(time.time() - t0))
    except Exception as e:
        st = "cancelled" if ctl["kill"].is_set() else "failed"
        msg = "stopped from HQ" if st == "cancelled" else f"{type(e).__name__}: {e}"[:400]
        ex("UPDATE runs SET status=?, ended=?, error=?, secs=? WHERE id=? AND status='running'",
           st, now(), msg, int(time.time() - t0), r["id"])
        if st == "failed":
            prj = q1("SELECT title FROM projects WHERE id=?", r["project_id"]) or {"title": "?"}
            event(r["workspace_id"], "adex", "alert", "Engine step FAILED", f"{prj['title']} · {msg[:120]}")
            notify(r["workspace_id"], f"Adex HQ · Engine step failed\n{prj['title']}\n{msg[:200]}")
    finally:
        with RUN_LOCK:
            if RUNNING.get(r["id"]) is ctl:  # a held run may already be claimed again after resume
                RUNNING.pop(r["id"], None)


def run_out_path(ws, rid):
    return FILES / ws / "runs" / f"{int(rid)}.md"


def run_output(ws, rid):
    p = run_out_path(ws, rid)
    return p.read_text(encoding="utf-8") if p.is_file() else ""


def run_done(r, text, usd, secs):
    ws = r["workspace_id"]
    out = run_out_path(ws, r["id"])
    with RUN_LOCK:  # a Stop / Stop all that landed meanwhile wins: nothing is saved, the step does not move
        ctl = RUNNING.get(r["id"])
        if (ctl and ctl["kill"].is_set()) or not exn(
                "UPDATE runs SET status='done', ended=?, out=?, usd=?, secs=? WHERE id=? AND status='running'",
                now(), out.name, usd, secs, r["id"]):
            return
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    s = q1("SELECT s.*, p.title, c.name AS client FROM steps s JOIN projects p ON p.id=s.project_id "
           "JOIN clients c ON c.id=p.client_id WHERE s.id=?", r["step_id"])
    if not s:
        return
    with STEP_LOCK:  # the draft is saved; moving the workflow on must never turn into a false "FAILED"
        cur = q1("SELECT state FROM steps WHERE id=?", s["id"])
        advance = bool(not r["redo"] and cur and cur["state"] == "now")
        if advance:
            update_step(ws, s["id"], "done", f"by the engine in {max(1, round(secs / 60))} min")
    if advance:
        nxt = q1("SELECT * FROM steps WHERE project_id=? AND state='now'", s["project_id"])
        if nxt and nxt["who"] == "you":
            notify(ws, f"Adex HQ · Draft ready → needs you\n{s['client']}: {nxt['name']}\n({s['title']})")
    else:
        event(ws, "adex", "done", f"Engine {'redo ' if r['redo'] else ''}draft ready: {s['name']}", s["title"])


def clip(t, n):
    t = (t or "").strip()
    return t if len(t) <= n else t[:n] + "\n…(cut)"


def engine_prompt(r):
    ws = r["workspace_id"]
    s = q1("SELECT * FROM steps WHERE id=?", r["step_id"])
    prj = q1("SELECT p.*, c.name AS client, c.industry, c.website, c.location, c.notes AS cnotes FROM projects p "
             "JOIN clients c ON c.id=p.client_id WHERE p.id=?", r["project_id"])
    svc = q1("SELECT * FROM services WHERE workspace_id=? AND sid=?", ws, prj["sid"]) or {"name": prj["sid"]}
    steps = q("SELECT * FROM steps WHERE project_id=? ORDER BY idx", prj["id"])
    flow = "\n".join(f"{x['idx'] + 1}. {x['name']} ({x['who']}{', done' if x['state'] == 'done' else ''})"
                     + ("   <- THIS STEP" if x["id"] == s["id"] else "") for x in steps)
    earlier = []
    for x in steps:
        if x["idx"] >= s["idx"]:
            break
        lr = q1("SELECT id FROM runs WHERE step_id=? AND status='done' ORDER BY id DESC LIMIT 1", x["id"])
        body = clip(run_output(ws, lr["id"]), 8000) if lr else ""
        if body or x["note"]:
            earlier.append(f"## {x['name']} ({x['who']})\n" + (f"Note: {x['note']}\n" if x["note"] else "") + body)
    other = []
    for o in q("SELECT r.id, p.title, st.name FROM runs r JOIN projects p ON p.id=r.project_id "
               "JOIN steps st ON st.id=r.step_id WHERE p.client_id=? AND p.id!=? AND r.status='done' "
               "ORDER BY r.id DESC LIMIT 4", prj["client_id"], prj["id"]):
        other.append(f"## {o['title']} · {o['name']}\n{clip(run_output(ws, o['id']), 3000)}")
    card = (("Name", prj["client"]), ("Industry", prj["industry"]), ("Website", prj["website"]),
            ("Location", prj["location"]), ("Notes", prj["cnotes"]), ("Due", prj["due"]))
    pb = GE_DIR / "playbooks"
    parts = [
        f"# Task\nWrite the deliverable for the step **{s['name']}** of the project **{prj['title']}** "
        f"(service: {svc['name']}).\n\nWorkflow of this project:\n{flow}",
        "# Client\n" + "\n".join(f"* {k}: {v}" for k, v in card if v),
        f"# Owner note for this run (follow it)\n{r['note']}" if r.get("note") else "",
        ("# Earlier steps of this project\n" + "\n\n".join(earlier)) if earlier else "",
        ("# Other work already done for this client\n" + "\n\n".join(other)) if other else "",
        "# Playbooks\nFolder `playbooks/` in your working directory (README.md, archetypes/, industries/, channels/) — "
        "read the ones that fit before writing." if pb.is_dir() else "",
        "Write the deliverable now (Markdown only).",
    ]
    return "\n\n".join(x for x in parts if x)


def run_draft(r, ctl):
    wd = Path(tempfile.mkdtemp(prefix=f"hqrun{int(r['id'])}_"))  # outside the data folder; private per attempt
    cmd = claude_cmd() + ["-p", "--restricted", "--output-format", "json", "--model", "opus" if r["kind"].endswith(":opus") else "sonnet",
                          "--tools", ENGINE_TOOLS, "--allowedTools", ENGINE_TOOLS,
                          "--system-prompt", ENGINE_PROMPT.read_text(encoding="utf-8"),
                          "--setting-sources", "", "--strict-mcp-config", "--max-turns", "40"]
    if (GE_DIR / "playbooks").is_dir():  # a private copy inside the working dir: always readable under --restricted
        shutil.copytree(GE_DIR / "playbooks", wd / "playbooks", ignore=shutil.ignore_patterns("_drafts", "*.py"))
    prompt = engine_prompt(r)
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            encoding="utf-8", errors="replace", cwd=wd, start_new_session=os.name != "nt",
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    ctl["proc"] = proc
    if ctl["kill"].is_set():  # Stop pressed between claim and start
        kill_tree(proc)
    try:
        out, err = proc.communicate(prompt, timeout=ENGINE_TIMEOUT)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        try:
            proc.communicate(timeout=15)
        except subprocess.TimeoutExpired:
            pass
        raise TimeoutError(f"the engine took more than {ENGINE_TIMEOUT // 60} min")
    finally:
        shutil.rmtree(wd, ignore_errors=True)
    if ctl["kill"].is_set():
        raise InterruptedError("stopped from HQ")
    try:
        j = json.loads(out.strip().splitlines()[-1]) if out.strip() else {}
    except ValueError:
        j = {}
    text = (j.get("result") or "").strip()
    if proc.returncode or j.get("is_error") or len(text) < 40:
        raise RuntimeError(clip(text or err or f"claude exited {proc.returncode}", 300))
    return text, j.get("total_cost_usd")


def ge_call(path, body=None, timeout=20):
    req = urllib.request.Request(GE_URL + path, data=json.dumps(body).encode() if body is not None else None,
                                 method="POST" if body is not None else "GET", headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, OSError):
        return 503, {"error": "Growth Engine is not running"}


def ge_slug_for(ws, client_id):
    c = q1("SELECT * FROM clients WHERE id=? AND workspace_id=?", client_id, ws)
    if c.get("ge_slug"):
        return c["ge_slug"]
    intake = q1("SELECT s.note FROM steps s JOIN projects p ON p.id=s.project_id WHERE p.client_id=? AND s.who='you' "
                "AND s.name='Intake' AND s.state='done' ORDER BY s.id DESC LIMIT 1", client_id)
    notes = "\n".join(x for x in (c["notes"], intake and intake["note"]) if x)
    name = f"{c['name']} c{int(c['id'])}"  # client id in the name → its own GE product, even for same-named clients
    code, b = ge_call("/api/new", {"name": name, "url": c["website"],
                                   "oneliner": " · ".join(x for x in (c["industry"], c["location"]) if x), "notes": notes})
    if code == 200 and b.get("slug"):
        slug = b["slug"]
    elif "already exists" in str(b.get("error", "")):  # same client id = this client's own product (DB restored)
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    else:
        raise RuntimeError(f"Growth Engine could not create the product: {b.get('error') or code}")
    ex("UPDATE clients SET ge_slug=? WHERE id=?", slug, client_id)
    return slug


def run_ge(r, ctl):
    ws, target = r["workspace_id"], r["kind"].split(":", 1)[1]
    if not entitled(ws, "ge"):
        raise PermissionError("Growth Engine is not in this workspace's plan — do this step by hand")
    if target not in GE_STAGES:
        raise ValueError(f"unknown Growth Engine stage {target}")
    prj = q1("SELECT * FROM projects WHERE id=?", r["project_id"])
    slug = ge_slug_for(ws, prj["client_id"])
    deadline = time.time() + 2 * ENGINE_TIMEOUT
    ran = []
    for st in GE_STAGES[:GE_STAGES.index(target) + 1]:
        code, d = ge_call(f"/api/product/{slug}")
        if code != 200:
            raise RuntimeError(f"Growth Engine product {slug} not readable ({code})")
        force = bool(r["redo"]) and st == target
        if d["stages"].get(st) == "done" and not force:
            continue
        while True:  # one GE job per product: wait while another stage runs
            code, b = ge_call(f"/api/product/{slug}/run", {"stage": st, "force": force})
            if code == 200:
                break
            if code != 409 or time.time() > deadline or ctl["kill"].wait(10):
                raise RuntimeError(f"Growth Engine refused {st}: {b.get('msg') or b.get('error') or code}")
        ran.append(st)
        while True:
            if ctl["kill"].wait(8):
                ge_call(f"/api/product/{slug}/stop", {})
                raise InterruptedError("stopped from HQ")
            if time.time() > deadline:
                ge_call(f"/api/product/{slug}/stop", {})
                raise TimeoutError("Growth Engine took too long")
            code, d = ge_call(f"/api/product/{slug}")
            if code == 200 and not (d.get("job") or {}).get("running"):
                break
        if d["stages"].get(st) != "done":
            raise RuntimeError(f"Growth Engine stage {st} ended as {d['stages'].get(st)} — open Growth → {d.get('name', slug)}")
    code, d = ge_call(f"/api/product/{slug}")
    d = d if code == 200 else {}
    brief = d.get("brief") or {}
    files = [f for f in (d.get("files") or []) if f.startswith("out/")][:20]
    lines = [f"# Growth Engine · {target} — {d.get('name', slug)}", "",
             f"Stages run now: {', '.join(ran) or 'none (already done)'}. The full plan, report and landing page are in "
             f"**Growth → {d.get('name', slug)}**.", "", f"* Product: `{slug}`"]
    if brief.get("oneliner"):
        lines.append(f"* One-liner: {brief['oneliner']}")
    lines += ["", "## Files", *[f"* {f}" for f in files]]
    return "\n".join(lines) + f"\n\n<!-- ge:{slug} -->", (d.get("usage") or {}).get("usd")


def offer_edit_session(ws, pid):
    """The 'Edit on PC' step just started on a linked Reel Studio project → offer a headless edit (approve / autopilot)."""
    prj = q1("SELECT * FROM projects WHERE id=? AND workspace_id=?", pid, ws)
    st = q1("SELECT * FROM steps WHERE project_id=? AND state='now'", pid)
    if not prj or not prj.get("rs_path") or not st or st["who"] != "pc" or not st["name"].lower().startswith("edit") \
            or not entitled(ws, "rs"):
        return None
    payload = {"queue_job": {"project_id": pid, "kind": "edit_session"}}
    if q1("SELECT id FROM actions WHERE workspace_id=? AND payload=? AND status IN ('pending','needs_you')",
          ws, json.dumps(payload)) or \
            q1("SELECT id FROM jobs WHERE project_id=? AND kind='edit_session' AND status IN ('queued','running')", pid):
        return None
    return create_action(ws, "rs", f"Headless edit on PC: {prj['title']}",
                         "Claude Code edits the footage in raw/ up to a draft render (no final render, no posting); "
                         "then the proofs come to you", payload=payload)


# ---------------------------------------------------------------- Studio Worker jobs
def queue_job(ws, project_id, kind, params=None, note=""):
    if kind not in JOB_KINDS:
        raise ValueError("unknown job kind")
    prj = q1("SELECT * FROM projects WHERE id=? AND workspace_id=?", project_id, ws)
    if not prj:
        raise LookupError("no such project")
    if not prj.get("rs_path"):
        raise ValueError("link a Reel Studio project folder to this project first")
    dup = q1("SELECT id FROM jobs WHERE workspace_id=? AND project_id=? AND kind=? AND status IN ('queued','running')",
             ws, project_id, kind)
    if dup:
        return dup["id"]
    base = {"rs_path": prj["rs_path"]}
    if kind == "edit_session":
        base["skill"] = "ad-edit" if prj["sid"] == "videoad" else "reel-edit"
    jid = ex("INSERT INTO jobs(workspace_id,project_id,kind,status,params,progress,message,created) VALUES(?,?,?,?,?,?,?,?)",
             ws, project_id, kind, "queued", json.dumps({**base, **(params or {})}), 0, note, now())
    event(ws, "rs", "auto", f"Queued for PC: {JOB_KINDS[kind]}", prj["title"])
    return jid


def worker_auth(header):
    tok = (header or "").removeprefix("Bearer ").strip()
    if len(tok) < 20:
        return None
    return q1("SELECT * FROM workers WHERE token_hash=?", hashlib.sha256(tok.encode()).hexdigest())


def workers_state(ws):
    out = q("SELECT id,name,last_seen,info FROM workers WHERE workspace_id=? ORDER BY id", ws)
    for w in out:
        w["online"] = bool(w["last_seen"] and time.time() - w["last_seen"] < WORKER_ONLINE_S)
        w["info"] = json.loads(w["info"] or "{}")
    return out


def jobs_list(ws, limit=40):
    rows = q("SELECT j.*, p.title FROM jobs j LEFT JOIN projects p ON p.id=j.project_id WHERE j.workspace_id=? "
             "ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, j.id DESC LIMIT ?", ws, limit)
    for r in rows:
        r["params"] = json.loads(r["params"] or "{}")
        r["result"] = json.loads(r["result"] or "{}")
        r["label"] = JOB_KINDS.get(r["kind"], r["kind"])
    return rows


def job_finished(ws, job, ok, result, message):
    ex("UPDATE jobs SET status=?, progress=?, message=?, ended=?, result=? WHERE id=?",
       "done" if ok else "failed", 100 if ok else job["progress"], message[:500], now(), json.dumps(result), job["id"])
    prj = q1("SELECT * FROM projects WHERE id=?", job["project_id"]) or {"title": "?", "id": 0}
    label = JOB_KINDS.get(job["kind"], job["kind"])
    event(ws, "rs", "done" if ok else "alert", f"{label} {'done' if ok else 'FAILED'}", f"{prj['title']} · {message[:120]}")
    if not ok:
        notify(ws, f"Adex HQ · PC job failed: {label}\n{prj['title']}\n{message[:200]}")
        return
    # chain: proofs → you look at the sheet → approve → final render → review pack
    if job["kind"] == "proofs":
        create_action(ws, "rs", f"Proofs ready: {prj['title']}", "Look at the sheet; approve = start the final render",
                      payload={"queue_job": {"project_id": prj["id"], "kind": "render_final"}}, needs_you=True)
    elif job["kind"] == "edit_session":
        st = edit_step_now(prj["id"])
        if st:
            update_step(ws, st["id"], "done", f"headless edit done · {message[:120]}")  # -> proofs queued
        else:
            queue_job(ws, prj["id"], "proofs", note="after headless edit")
    elif job["kind"] == "render_final":
        queue_job(ws, prj["id"], "review_pack", {"video": result.get("final")}, "after final render")
        notify(ws, f"Adex HQ · Final render done: {prj['title']} ({result.get('version', '')})")


# ---------------------------------------------------------------- tower
def tower(ws):
    ap = get_setting(ws, "autopilot", {})
    needs = [dict(a, type="action") for a in q("SELECT * FROM actions WHERE workspace_id=? AND status='needs_you' "
                                                  "ORDER BY id DESC", ws)]
    for st in q("SELECT s.*, p.title, p.id AS pid, c.name AS client FROM steps s JOIN projects p ON p.id=s.project_id "
                "JOIN clients c ON c.id=p.client_id WHERE p.workspace_id=? AND s.state='now' AND s.who='you' "
                "AND p.status='active' ORDER BY p.id DESC", ws):
        needs.append({"type": "step", "id": st["id"], "module": "adex", "title": f"{st['client']}: {st['name']}",
                      "detail": st["title"], "project_id": st["pid"], "approval": "approv" in st["name"].lower()})
    for st in q("SELECT s.*, p.title, p.id AS pid, c.name AS client, "
                "(SELECT status FROM runs r WHERE r.step_id=s.id ORDER BY r.id DESC LIMIT 1) AS rstatus "
                "FROM steps s JOIN projects p ON p.id=s.project_id JOIN clients c ON c.id=p.client_id "
                "WHERE p.workspace_id=? AND s.state='now' AND s.who='engine' AND p.status='active' ORDER BY p.id DESC", ws):
        if st["kind"] == "manual" or st["rstatus"] in ("failed", "cancelled"):
            why = {"failed": " · engine failed — open to retry", "cancelled": " · engine stopped — open to retry"}.get(
                st["rstatus"], " · by hand for now (accounts not connected)")
            needs.append({"type": "step", "id": st["id"], "module": "adex", "title": f"{st['client']}: {st['name']}",
                          "detail": st["title"] + why, "project_id": st["pid"], "open_only": True})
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
            "ge_up": ge_up, "workers": workers_state(ws), "jobs": jobs_list(ws, 12),
            "runs": q("SELECT r.id, r.status, r.kind, r.started, r.created, r.ended, r.error, r.project_id, s.name, p.title "
                      "FROM runs r JOIN steps s ON s.id=r.step_id JOIN projects p ON p.id=r.project_id WHERE r.workspace_id=? "
                      "AND (r.status IN ('queued','running') OR r.id IN (SELECT id FROM runs WHERE workspace_id=? "
                      "ORDER BY id DESC LIMIT 4)) ORDER BY CASE r.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 "
                      "ELSE 2 END, r.id DESC LIMIT 10", ws, ws)}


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
            if parts[1:2] == ["worker"]:
                w = worker_auth(self.headers.get("Authorization"))
                if not w:
                    return self.send(401, {"error": "worker token"})
                return self.worker_api(method, parts[2:], w)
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
                    if ap.get("stopped") and not b["stopped"]:  # resume: held actions get a fresh cancel window
                        rewindow(ws, ap)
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
                        if m.get("paused") and not b["paused"]:
                            rewindow(ws, ap, b["module"])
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
        if len(p) == 3 and p[0] == "files":
            return self.serve_file(ws, int(p[1]), p[2])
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
        if p == ["jobs"]:
            return self.send(200, {"jobs": jobs_list(ws), "workers": workers_state(ws), "kinds": JOB_KINDS})
        if len(p) == 3 and p[0] == "projects" and p[2] == "jobs" and method == "POST":
            if not entitled(ws, "rs"):
                return self.send(403, {"error": "Reel Studio module not in your plan"})
            return self.send(200, {"id": queue_job(ws, int(p[1]), b.get("kind", ""))})
        if len(p) == 3 and p[0] == "projects" and p[2] == "link" and method == "POST":
            path = (b.get("rs_path") or "").strip().replace("\\", "/").strip("/")
            if path and (".." in path.split("/") or ":" in path or not re.fullmatch(r"[\w ./()-]+", path)):
                raise ValueError("give the project folder relative to C:\\content-creation, e.g. creator/adex/projects/2026-12-03_name")
            ex("UPDATE projects SET rs_path=? WHERE id=? AND workspace_id=?", path, int(p[1]), ws)
            if path:
                offer_edit_session(ws, int(p[1]))
            return self.send(200, {"ok": True})
        if len(p) == 2 and p[0] == "jobs" and method == "POST":  # cancel a queued or running job
            n = exn("UPDATE jobs SET status='cancelled', ended=? WHERE id=? AND workspace_id=? AND status IN ('queued','running')",
                    now(), int(p[1]), ws)
            if n:
                event(ws, "rs", "blocked", "You cancelled a PC job")
            return self.send(200 if n else 409, {"ok": bool(n)})
        if len(p) == 2 and p[0] == "steps" and method == "POST":
            update_step(ws, int(p[1]), b.get("state", "done"), (b.get("note") or "").strip())
            return self.send(200, {"ok": True})
        if len(p) == 3 and p[0] == "steps" and p[2] == "run" and method == "POST":  # run / retry / redo an engine step
            return self.send(200, {"id": queue_run(ws, int(p[1]), (b.get("note") or "").strip())})
        if len(p) == 3 and p[0] == "runs" and p[2] == "output":
            r = q1("SELECT * FROM runs WHERE id=? AND workspace_id=?", int(p[1]), ws)
            if not r:
                return self.send(404, {"error": "not found"})
            return self.send(200, {"id": r["id"], "status": r["status"], "text": run_output(ws, r["id"]),
                                   "ended": r["ended"], "usd": r["usd"], "secs": r["secs"], "error": r["error"]})
        if len(p) == 3 and p[0] == "runs" and p[2] == "cancel" and method == "POST":
            if not q1("SELECT id FROM runs WHERE id=? AND workspace_id=? AND status IN ('queued','running')", int(p[1]), ws):
                return self.send(409, {"error": "not running any more"})
            kill_run(int(p[1]), "you cancelled")
            event(ws, "adex", "blocked", "You cancelled an engine step")
            return self.send(200, {"ok": True})
        if len(p) == 3 and p[0] == "projects" and p[2] == "edit" and method == "POST":  # headless edit, your own tap
            if not entitled(ws, "rs"):
                return self.send(403, {"error": "Reel Studio module not in your plan"})
            notes = (b.get("notes") or "").strip()[:2000]
            return self.send(200, {"id": queue_job(ws, int(p[1]), "edit_session", {"notes": notes}, "started by you")})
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

    def worker_api(self, method, p, w):
        ws = w["workspace_id"]
        if p == ["files"] and method == "POST":  # raw upload: X-Job, X-Name headers
            return self.upload(ws, w)
        b = self.body() if method == "POST" else {}
        ex("UPDATE workers SET last_seen=?, info=COALESCE(?, info) WHERE id=?", time.time(),
           json.dumps(b["info"]) if b.get("info") else None, w["id"])
        ap = get_setting(ws, "autopilot", {})
        held = bool(ap.get("stopped") or ap.get("modules", {}).get("rs", {}).get("paused"))
        if p == ["heartbeat"]:
            running = [r["id"] for r in q("SELECT id FROM jobs WHERE workspace_id=? AND status='running' AND worker=?", ws, w["name"])]
            cancelled = [r["id"] for r in q("SELECT id FROM jobs WHERE workspace_id=? AND status='cancelled' AND worker=? "
                                            "AND ended>?", ws, w["name"], (dt.datetime.now() - dt.timedelta(minutes=10)).isoformat())]
            return self.send(200, {"stop": held, "cancel": cancelled, "running": running})
        if p == ["claim"]:
            if held or not entitled(ws, "rs"):
                return self.send(200, {"job": None, "held": held})
            j = q1("SELECT * FROM jobs WHERE workspace_id=? AND status='queued' ORDER BY id LIMIT 1", ws)
            if not j:
                return self.send(200, {"job": None})
            if not exn("UPDATE jobs SET status='running', worker=?, started=?, message='started' WHERE id=? "
                       "AND status='queued'", w["name"], now(), j["id"]):
                return self.send(200, {"job": None})  # cancelled (or claimed) in the meantime
            j["params"] = json.loads(j["params"] or "{}")
            event(ws, "rs", "auto", f"PC started: {JOB_KINDS.get(j['kind'], j['kind'])}", j["params"].get("rs_path", ""))
            return self.send(200, {"job": {k: j[k] for k in ("id", "kind", "params")}})
        if len(p) == 3 and p[0] == "jobs":
            j = q1("SELECT * FROM jobs WHERE id=? AND workspace_id=? AND worker=?", int(p[1]), ws, w["name"])
            if not j or j["status"] != "running":
                return self.send(409, {"error": "job not running"})
            if p[2] == "progress":
                ex("UPDATE jobs SET progress=?, message=? WHERE id=?", max(0, min(99, int(b.get("progress", 0)))),
                   str(b.get("message", ""))[:300], j["id"])
                return self.send(200, {"ok": True})
            if p[2] == "done":
                job_finished(ws, j, bool(b.get("ok")), b.get("result") or {}, str(b.get("message", "")))
                return self.send(200, {"ok": True})
        return self.send(404, {"error": "not found"})

    def upload(self, ws, w):
        jid = int(self.headers.get("X-Job") or 0)
        name = re.sub(r"[^\w.-]+", "_", Path(self.headers.get("X-Name") or "file").name)[:120]
        n = int(self.headers.get("Content-Length") or 0)
        if not q1("SELECT id FROM jobs WHERE id=? AND workspace_id=? AND worker=?", jid, ws, w["name"]):
            return self.send(404, {"error": "no such job"})
        if n <= 0 or n > MAX_UPLOAD or name.startswith("."):
            return self.send(413, {"error": "file too big (max 200 MB) or empty"})
        d = FILES / ws / str(jid)
        d.mkdir(parents=True, exist_ok=True)
        left = n
        with open(d / name, "wb") as f:
            while left:
                chunk = self.rfile.read(min(1 << 20, left))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        return self.send(200, {"ok": True, "name": name, "url": f"/api/files/{jid}/{name}"})

    def serve_file(self, ws, jid, name):
        f = (FILES / ws / str(jid) / Path(name).name)
        if not q1("SELECT id FROM jobs WHERE id=? AND workspace_id=?", jid, ws) or not f.is_file():
            return self.send(404, {"error": "not found"})
        return self.send(200, f.read_bytes(), mimetypes.guess_type(f.name)[0] or "application/octet-stream")

    def ge_raw(self, path):
        if not re.fullmatch(r"/(report/[a-z0-9-]+|p/[a-z0-9-]+/out/[\w./-]+|p/[a-z0-9-]+/input/store/[\w.-]+)", path) or ".." in path:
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
    ex("UPDATE runs SET status='queued', started=NULL WHERE status='running'")  # cut by a restart/deploy → runs again
    H.dev = dev
    stop = threading.Event()
    threading.Thread(target=scheduler, args=(stop,), daemon=True).start()
    threading.Thread(target=ge_sync, args=(stop,), daemon=True).start()
    threading.Thread(target=engine_loop, args=(stop,), daemon=True).start()
    for _ in range(ENGINE_PAR):
        threading.Thread(target=engine_worker, args=(stop,), daemon=True).start()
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
    p = sp.add_parser("worker-token")
    p.add_argument("--name", default="pc")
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
    elif a.cmd == "worker-token":
        init_db()
        tok = secrets.token_urlsafe(32)
        ex("DELETE FROM workers WHERE workspace_id=? AND name=?", OWNER_WS, a.name)
        ex("INSERT INTO workers(workspace_id,name,token_hash,created) VALUES(?,?,?,?)", OWNER_WS, a.name,
           hashlib.sha256(tok.encode()).hexdigest(), now())
        print(tok)  # read by deploy.py worker-setup and written to a local file; never shown
    else:
        serve(a.port, a.dev)


if __name__ == "__main__":
    main()
