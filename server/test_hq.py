"""python -m unittest server/test_hq.py  (from adex-hq/) — temp DB, real HTTP server, no network needed."""
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

TMP = tempfile.mkdtemp()
os.environ["HQ_DB"] = os.path.join(TMP, "t.sqlite")
os.environ["GE_URL"] = "http://127.0.0.1:9"  # nothing listens → GE treated as down

import importlib.util, pathlib  # noqa: E401,E402

spec = importlib.util.spec_from_file_location("hq", pathlib.Path(__file__).with_name("hq.py"))
hq = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hq)

TEST_PW = "test-only-pw-123"  # test value for the local test DB only
FAKE_CLAUDE = os.path.join(TMP, "fake_claude.py")  # stands in for `claude -p` (mode = first arg)
with open(FAKE_CLAUDE, "w", encoding="utf-8") as f:
    f.write("""import sys, json, time
mode = sys.argv[1]
prompt = sys.stdin.read()
if mode == "slow":
    time.sleep(30)
if mode == "err":
    print(json.dumps({"is_error": True, "result": "model overloaded"}))
    sys.exit(1)
print(json.dumps({"result": "# Draft\\n\\nSummary line one.\\n\\n" + prompt[:1500], "total_cost_usd": 0.01}))
""")


def fake(mode):
    hq.CLAUDE_CMD = [__import__("sys").executable, FAKE_CLAUDE, mode]


class Client:
    def __init__(self, base):
        self.base, self.cookie = base, ""

    def call(self, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method="POST" if data is not None else "GET",
                                     headers={"Content-Type": "application/json", "Cookie": self.cookie})
        try:
            with urllib.request.urlopen(req) as r:
                sc = r.headers.get("Set-Cookie")
                if sc and sc.startswith("hq="):
                    self.cookie = sc.split(";")[0]
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")


class HQTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        hq.init_db()
        hq.init_db("other", "Other Co")  # second workspace for isolation tests
        uid = hq.ex("INSERT INTO users(email,name,pw,created) VALUES(?,?,?,?)", "owner@test.local", "O", hq.hash_pw(TEST_PW), hq.now())
        hq.ex("INSERT INTO memberships VALUES(?,?,?)", uid, "adex", "owner")
        uid2 = hq.ex("INSERT INTO users(email,name,pw,created) VALUES(?,?,?,?)", "other@test.local", "X", hq.hash_pw(TEST_PW), hq.now())
        hq.ex("INSERT INTO memberships VALUES(?,?,?)", uid2, "other", "owner")
        hq.ex("UPDATE entitlements SET status='cancelled' WHERE workspace_id='other' AND module_id='ge'")
        import hashlib, secrets
        cls.wtok = secrets.token_urlsafe(32)
        hq.ex("INSERT INTO workers(workspace_id,name,token_hash,created) VALUES(?,?,?,?)", "adex", "pc",
              hashlib.sha256(cls.wtok.encode()).hexdigest(), hq.now())
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), hq.H)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        cls.c = Client(cls.base)
        assert cls.c.call("/api/login", {"email": "owner@test.local", "password": TEST_PW})[0] == 200

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_auth_required(self):
        self.assertEqual(Client(self.base).call("/api/me")[0], 401)
        self.assertEqual(Client(self.base).call("/api/login", {"email": "owner@test.local", "password": "nope"})[0], 401)

    def test_me_and_entitlements(self):
        code, me = self.c.call("/api/me")
        self.assertEqual(code, 200)
        self.assertEqual(me["workspace"]["id"], "adex")
        self.assertIn("ge", [m["id"] for m in me["modules"]])

    def test_order_creates_projects_and_steps(self):
        _, cl = self.c.call("/api/agency/clients", {"name": "Smile Dental", "industry": "Dental", "location": "Pune"})
        code, r = self.c.call("/api/agency/orders", {"client_id": cl["id"], "package": "adsleads"})
        self.assertEqual(code, 200)
        self.assertEqual(len(r["projects"]), 6)
        _, prj = self.c.call(f"/api/agency/projects/{r['projects'][0]}")
        self.assertEqual(prj["steps"][0]["state"], "now")
        self.c.call(f"/api/agency/steps/{prj['steps'][0]['id']}", {"state": "done"})
        _, prj = self.c.call(f"/api/agency/projects/{r['projects'][0]}")
        self.assertEqual([s["state"] for s in prj["steps"][:2]], ["done", "now"])
        # double tap on an already-done step must not advance the project again
        self.assertEqual(self.c.call(f"/api/agency/steps/{prj['steps'][0]['id']}", {"state": "done"})[0], 400)
        self.assertEqual(self.c.call(f"/api/agency/projects/{r['projects'][0]}")[1]["steps"][1]["state"], "now")
        code, r2 = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "reel", "qty": 4}, {"sid": "audit", "qty": 1}]})
        self.assertEqual(r2["total"], 4 * 2499 + 4999)

    def test_needs_you_in_assist_mode(self):
        _, a = self.c.call("/api/actions", {"module": "ge", "title": "Raise budget", "money": True})
        t = self.c.call("/api/tower")[1]
        self.assertIn(a["id"], [n["id"] for n in t["needs"] if n["type"] == "action"])
        self.assertEqual(self.c.call(f"/api/actions/{a['id']}/approve", {"note": "ok"})[0], 400)  # money needs words
        self.assertEqual(self.c.call(f"/api/actions/{a['id']}/approve", {"note": "haan budget badha do"})[0], 200)

    def test_cancel_window_and_stop_all(self):
        self.c.call("/api/autopilot", {"module": "ge", "mode": "autopilot"})
        self.c.call("/api/autopilot", {"cancel_window_min": 1})
        _, a = self.c.call("/api/actions", {"module": "ge", "title": "Pause ad A1", "money": True})
        t = self.c.call("/api/tower")[1]
        self.assertIn(a["id"], [x["id"] for x in t["pending"]])
        self.assertEqual(self.c.call(f"/api/actions/{a['id']}/cancel", {})[0], 200)
        # stop all: due actions are held
        self.c.call("/api/autopilot", {"stopped": True})
        _, b = self.c.call("/api/actions", {"module": "ge", "title": "Pause ad A2", "money": True})
        hq.ex("UPDATE actions SET run_at=? WHERE id=?", time.time() - 1, b["id"])
        stop = threading.Event()
        th = threading.Thread(target=hq.scheduler, args=(stop,), daemon=True)
        th.start()
        time.sleep(3.5)
        self.assertEqual(hq.q1("SELECT status FROM actions WHERE id=?", b["id"])["status"], "pending")
        try:
            # resume: the held action gets a FRESH cancel window (must not fire at once)
            self.c.call("/api/autopilot", {"stopped": False})
            time.sleep(3.5)
            row = hq.q1("SELECT status, run_at FROM actions WHERE id=?", b["id"])
            self.assertEqual(row["status"], "pending")
            self.assertGreater(row["run_at"], time.time() + 30)
            # once that window passes it runs
            hq.ex("UPDATE actions SET run_at=? WHERE id=?", time.time() - 1, b["id"])
            time.sleep(3.5)
            self.assertEqual(hq.q1("SELECT status FROM actions WHERE id=?", b["id"])["status"], "executed")
        finally:
            stop.set()
            self.c.call("/api/autopilot", {"stopped": False})
            self.c.call("/api/autopilot", {"module": "ge", "mode": "assist"})

    def test_workspace_isolation(self):
        other = Client(self.base)
        self.assertEqual(other.call("/api/login", {"email": "other@test.local", "password": TEST_PW})[0], 200)
        _, mine = self.c.call("/api/agency/clients", {"name": "Only Mine"})
        names = [c["name"] for c in other.call("/api/agency/clients")[1]]
        self.assertNotIn("Only Mine", names)
        self.assertEqual(other.call(f"/api/agency/orders", {"client_id": mine["id"], "package": "reels"})[0], 400)
        self.assertEqual(other.call("/api/ge/products")[0], 403)  # GE not in their plan

    def test_ge_down_is_503(self):
        self.assertEqual(self.c.call("/api/ge/products")[0], 503)
        self.assertEqual(self.c.call("/api/gefile/report/../../etc")[0], 404)

    def worker_call(self, path, body=None, raw=None, headers=None, token=None):
        h = {"Authorization": f"Bearer {token or self.wtok}", **(headers or {})}
        data = raw if raw is not None else json.dumps(body or {}).encode()
        if raw is None:
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base + "/api/worker" + path, data=data, headers=h, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def test_studio_worker_chain(self):
        self.assertEqual(self.worker_call("/heartbeat", token="x" * 40)[0], 401)
        _, cl = self.c.call("/api/agency/clients", {"name": "Reel Client"})
        _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "reel", "qty": 1}]})
        pid = o["projects"][0]
        self.assertEqual(self.c.call(f"/api/agency/projects/{pid}/jobs", {"kind": "proofs"})[0], 400)  # no folder yet
        self.assertEqual(self.c.call(f"/api/agency/projects/{pid}/link", {"rs_path": "../etc"})[0], 400)
        self.assertEqual(self.c.call(f"/api/agency/projects/{pid}/link", {"rs_path": "creator/adex/projects/x"})[0], 200)
        # walk to "Edit on PC" and mark it done → proofs job queued by itself
        prj = self.c.call(f"/api/agency/projects/{pid}")[1]
        for s in prj["steps"]:
            self.c.call(f"/api/agency/steps/{s['id']}", {"state": "done", "note": "looks good"})
            if s["name"].startswith("Edit"):
                break
        jobs = self.c.call("/api/agency/jobs")[1]["jobs"]
        proofs = [j for j in jobs if j["project_id"] == pid and j["kind"] == "proofs"]
        self.assertEqual(len(proofs), 1)
        # stop all → nothing claimed
        self.c.call("/api/autopilot", {"stopped": True})
        self.assertIsNone(self.worker_call("/claim")[1]["job"])
        self.assertTrue(self.worker_call("/heartbeat")[1]["stop"])
        self.c.call("/api/autopilot", {"stopped": False})
        _, r = self.worker_call("/claim")
        job = r["job"]
        self.assertEqual(job["kind"], "proofs")
        self.assertEqual(job["params"]["rs_path"], "creator/adex/projects/x")
        self.assertEqual(self.worker_call(f"/jobs/{job['id']}/progress", {"progress": 40, "message": "proofs 40%"})[0], 200)
        code, up = self.worker_call("/files", raw=b"\xff\xd8jpegdata", headers={"X-Job": str(job["id"]), "X-Name": "sheet.jpg"})
        self.assertEqual(code, 200)
        req = urllib.request.Request(self.base + up["url"], headers={"Cookie": self.c.cookie})
        with urllib.request.urlopen(req) as rr:
            self.assertEqual(rr.read(), b"\xff\xd8jpegdata")
        self.assertEqual(Client(self.base).call(up["url"])[0], 401)  # needs login
        self.worker_call(f"/jobs/{job['id']}/done", {"ok": True, "message": "done", "result": {"sheet": up["url"]}})
        # proofs done → "Needs you" action; approving queues the final render
        t = self.c.call("/api/tower")[1]
        act = [n for n in t["needs"] if n["type"] == "action" and n["title"].startswith("Proofs ready")]
        self.assertEqual(len(act), 1)
        self.assertEqual(self.c.call(f"/api/actions/{act[0]['id']}/approve", {"note": "proofs clean"})[0], 200)
        _, r = self.worker_call("/claim")
        self.assertEqual(r["job"]["kind"], "render_final")
        self.worker_call(f"/jobs/{r['job']['id']}/done", {"ok": True, "message": "done → v1", "result": {"version": "v1", "final": "versions/v1/final.mp4"}})
        _, r = self.worker_call("/claim")
        self.assertEqual(r["job"]["kind"], "review_pack")
        self.worker_call(f"/jobs/{r['job']['id']}/done", {"ok": False, "message": "review_pack failed"})
        st = {j["kind"]: j["status"] for j in self.c.call("/api/agency/jobs")[1]["jobs"] if j["project_id"] == pid}
        self.assertEqual(st, {"proofs": "done", "render_final": "done", "review_pack": "failed"})

    # ------------------------------------------------------------ M2b: engine steps + headless edit
    def run_now(self, step_id):
        r = hq.q1("SELECT * FROM runs WHERE step_id=? AND status='queued' ORDER BY id DESC LIMIT 1", step_id)
        self.assertIsNotNone(r, "no queued run")
        hq.ex("UPDATE runs SET status='running' WHERE id=?", r["id"])
        hq.execute_run(r)
        return hq.q1("SELECT * FROM runs WHERE id=?", r["id"])

    def test_engine_draft_auto_run_redo_and_fail(self):
        _, cl = self.c.call("/api/agency/clients", {"name": "Hill Cafe", "industry": "Cafe", "location": "Manali"})
        _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "static", "qty": 1}]})
        prj = self.c.call(f"/api/agency/projects/{o['projects'][0]}")[1]
        concept = prj["steps"][0]
        self.assertEqual((concept["who"], concept["kind"]), ("engine", "draft"))
        # manual mode: nothing starts by itself
        self.c.call("/api/autopilot", {"module": "adex", "mode": "manual"})
        try:
            hq.engine_tick()
            self.assertIsNone(hq.q1("SELECT id FROM runs WHERE step_id=?", concept["id"]))
        finally:
            self.c.call("/api/autopilot", {"module": "adex", "mode": "assist"})
        # assist: queued once by itself, then the draft lands and the next step starts
        hq.engine_tick()
        hq.engine_tick()
        self.assertEqual(hq.q1("SELECT COUNT(*) n FROM runs WHERE step_id=?", concept["id"])["n"], 1)
        fake("ok")
        run = self.run_now(concept["id"])
        self.assertEqual(run["status"], "done")
        prj = self.c.call(f"/api/agency/projects/{prj['id']}")[1]
        self.assertEqual([s["state"] for s in prj["steps"]], ["done", "now", "todo"])
        self.assertEqual(prj["steps"][0]["run"]["status"], "done")
        out = self.c.call(f"/api/agency/runs/{run['id']}/output")[1]
        self.assertIn("Hill Cafe", out["text"])
        self.assertIn("Concept", out["text"])
        # redo with a note: new draft, workflow does not move
        self.assertEqual(self.c.call(f"/api/agency/steps/{concept['id']}/run", {"note": "make it warmer"})[0], 200)
        self.assertEqual(self.c.call(f"/api/agency/steps/{concept['id']}/run", {})[0], 400)  # already queued
        run2 = self.run_now(concept["id"])
        self.assertEqual((run2["status"], run2["redo"]), ("done", 1))
        self.assertIn("make it warmer", self.c.call(f"/api/agency/runs/{run2['id']}/output")[1]["text"])
        self.assertEqual(self.c.call(f"/api/agency/projects/{prj['id']}")[1]["steps"][1]["state"], "now")
        # other workspace cannot read the draft
        other = Client(self.base)
        other.call("/api/login", {"email": "other@test.local", "password": TEST_PW})
        self.assertEqual(other.call(f"/api/agency/runs/{run['id']}/output")[0], 404)
        # non-engine step cannot be run
        self.assertEqual(self.c.call(f"/api/agency/steps/{prj['steps'][1]['id']}/run", {})[0], 400)
        # failure → step stays, shows in Needs you, Retry works
        _, o2 = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "missed", "qty": 1}]})
        p2 = self.c.call(f"/api/agency/projects/{o2['projects'][0]}")[1]
        self.c.call(f"/api/agency/steps/{p2['steps'][0]['id']}", {"state": "done"})  # Number (you)
        tpl = p2["steps"][1]
        hq.engine_tick()
        fake("err")
        self.assertEqual(self.run_now(tpl["id"])["status"], "failed")
        hq.engine_tick()  # failed steps are NOT retried by themselves
        self.assertIsNone(hq.q1("SELECT id FROM runs WHERE step_id=? AND status='queued'", tpl["id"]))
        t = self.c.call("/api/tower")[1]
        self.assertIn(tpl["id"], [n["id"] for n in t["needs"] if n["type"] == "step" and n.get("open_only")])
        self.assertEqual(self.c.call(f"/api/agency/steps/{tpl['id']}/run", {})[0], 200)
        fake("ok")
        self.assertEqual(self.run_now(tpl["id"])["status"], "done")

    def test_engine_stop_all_kills_run(self):
        _, cl = self.c.call("/api/agency/clients", {"name": "Stop Co"})
        _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "static", "qty": 1}]})
        st = self.c.call(f"/api/agency/projects/{o['projects'][0]}")[1]["steps"][0]
        self.c.call(f"/api/agency/steps/{st['id']}/run", {})
        r = hq.q1("SELECT * FROM runs WHERE step_id=? AND status='queued'", st["id"])
        self.c.call("/api/autopilot", {"stopped": True})
        try:
            self.assertIsNone(hq.claim_run())  # held while stopped
            hq.ex("UPDATE runs SET status='running' WHERE id=?", r["id"])
            fake("slow")
            th = threading.Thread(target=hq.execute_run, args=(r,), daemon=True)
            th.start()
            time.sleep(1.5)
            t0 = time.time()
            hq.engine_tick()  # sees Stop all → kills the running step
            th.join(10)
            self.assertLess(time.time() - t0, 8)
            self.assertEqual(hq.q1("SELECT status FROM runs WHERE id=?", r["id"])["status"], "queued")  # held, not lost
            self.assertEqual(hq.q1("SELECT state FROM steps WHERE id=?", st["id"])["state"], "now")
            self.assertIsNone(hq.claim_run())
            self.c.call("/api/autopilot", {"stopped": False})
            fake("ok")
            again = hq.claim_run()
            while again and again["id"] != r["id"]:  # other tests' queued runs
                hq.ex("UPDATE runs SET status='cancelled' WHERE id=?", again["id"])
                hq.RUNNING.pop(again["id"], None)
                again = hq.claim_run()
            self.assertEqual(again["id"], r["id"])
            hq.execute_run(again)
            self.assertEqual(hq.q1("SELECT state FROM steps WHERE id=?", st["id"])["state"], "done")
            # your own Stop on a step = cancelled (no auto restart)
            _, o2 = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "static", "qty": 1}]})
            st2 = self.c.call(f"/api/agency/projects/{o2['projects'][0]}")[1]["steps"][0]
            rid = self.c.call(f"/api/agency/steps/{st2['id']}/run", {})[1]["id"]
            self.assertEqual(self.c.call(f"/api/agency/runs/{rid}/cancel", {})[0], 200)
            self.assertEqual(self.c.call(f"/api/agency/runs/{rid}/cancel", {})[0], 409)
            hq.engine_tick()
            self.assertIsNone(hq.q1("SELECT id FROM runs WHERE step_id=? AND status='queued'", st2["id"]))
        finally:
            self.c.call("/api/autopilot", {"stopped": False})
            fake("ok")

    def test_approval_steps_need_own_words(self):
        _, cl = self.c.call("/api/agency/clients", {"name": "Words Co"})
        _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "reel", "qty": 1}]})
        steps = self.c.call(f"/api/agency/projects/{o['projects'][0]}")[1]["steps"]
        self.c.call(f"/api/agency/steps/{steps[0]['id']}", {"state": "done"})  # Script (marked by hand)
        self.assertEqual(self.c.call(f"/api/agency/steps/{steps[1]['id']}", {"state": "done"})[0], 400)
        self.assertEqual(self.c.call(f"/api/agency/steps/{steps[1]['id']}", {"state": "done", "note": "ok"})[0], 400)
        self.assertEqual(self.c.call(f"/api/agency/steps/{steps[1]['id']}", {"state": "done", "note": "script theek hai"})[0], 200)

    def test_headless_edit_offer_and_chain(self):
        _, cl = self.c.call("/api/agency/clients", {"name": "Edit Co"})
        _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "videoad", "qty": 1}]})
        pid = o["projects"][0]
        self.c.call(f"/api/agency/projects/{pid}/link", {"rs_path": "creator/adex/projects/edit-co"})
        for s in self.c.call(f"/api/agency/projects/{pid}")[1]["steps"]:
            if s["name"].startswith("Edit"):
                break
            self.c.call(f"/api/agency/steps/{s['id']}", {"state": "done", "note": "approved by me"})
        t = self.c.call("/api/tower")[1]
        offers = [n for n in t["needs"] if n["type"] == "action" and n["title"] == "Headless edit on PC: Video ad"]
        self.assertEqual(len(offers), 1)
        self.c.call(f"/api/agency/projects/{pid}/link", {"rs_path": "creator/adex/projects/edit-co"})  # no duplicate
        self.assertEqual(len([n for n in self.c.call("/api/tower")[1]["needs"]
                              if n["type"] == "action" and n["title"] == "Headless edit on PC: Video ad"]), 1)
        self.assertEqual(self.c.call(f"/api/actions/{offers[0]['id']}/approve", {"note": ""})[0], 200)
        _, r = self.worker_call("/claim")
        while r["job"] and r["job"]["kind"] != "edit_session":  # leftovers from other tests
            self.worker_call(f"/jobs/{r['job']['id']}/done", {"ok": False, "message": "skip"})
            _, r = self.worker_call("/claim")
        job = r["job"]
        self.assertEqual(job["params"]["skill"], "ad-edit")
        self.worker_call(f"/jobs/{job['id']}/done", {"ok": True, "message": "draft ready", "result": {}})
        steps = {s["name"]: s["state"] for s in self.c.call(f"/api/agency/projects/{pid}")[1]["steps"]}
        self.assertEqual(steps["Edit on PC"], "done")
        jobs = [j for j in self.c.call("/api/agency/jobs")[1]["jobs"] if j["project_id"] == pid]
        self.assertIn(("proofs", "queued"), [(j["kind"], j["status"]) for j in jobs])
        # your own tap with notes
        self.assertEqual(self.c.call(f"/api/agency/projects/{pid}/edit", {"notes": "punchier hook"})[0], 200)
        j = [j for j in self.c.call("/api/agency/jobs")[1]["jobs"] if j["project_id"] == pid and j["kind"] == "edit_session"
             and j["status"] == "queued"][0]
        self.assertEqual(j["params"]["notes"], "punchier hook")
        hq.ex("UPDATE jobs SET status='cancelled' WHERE project_id=? AND status='queued'", pid)

    def test_engine_ge_step_runs_missing_stages(self):
        from http.server import BaseHTTPRequestHandler
        stages = {k: "todo" for k in hq.GE_STAGES}
        calls = []

        class GE(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def reply(self, code, body):
                b = json.dumps(body).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def do_GET(self):
                self.reply(200, {"name": "GE Clinic", "stages": stages, "job": {"running": False},
                                 "files": ["out/01_brief.json"], "brief": {"oneliner": "Clinic"}, "usage": {"usd": 0.5}})

            def do_POST(self):
                b = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                calls.append((self.path, b))
                if self.path == "/api/new":
                    return self.reply(200, {"ok": True, "slug": "ge-clinic"})
                if self.path.endswith("/run"):
                    stages[b["stage"]] = "done"
                return self.reply(200, {"ok": True})

        srv = ThreadingHTTPServer(("127.0.0.1", 0), GE)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        old = hq.GE_URL
        hq.GE_URL = f"http://127.0.0.1:{srv.server_address[1]}"
        try:
            stages["classify"] = "done"  # already done → must not run again
            _, cl = self.c.call("/api/agency/clients", {"name": "GE Clinic", "industry": "Dental"})
            _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "strategy", "qty": 1}]})
            steps = self.c.call(f"/api/agency/projects/{o['projects'][0]}")[1]["steps"]
            self.c.call(f"/api/agency/steps/{steps[0]['id']}", {"state": "done", "note": "2 dentists, implants focus"})
            mk = steps[2]  # Market + local competitors (ge:market) — brief must run first
            self.assertEqual(steps[1]["kind"], "ge:brief")
            hq.engine_tick()
            run = self.run_now(steps[1]["id"])
            self.assertEqual(run["status"], "done", run["error"])
            hq.engine_tick()  # the next engine step starts by itself
            run2 = self.run_now(mk["id"])
            self.assertEqual(run2["status"], "done", run2["error"])
            ran = [b["stage"] for p, b in calls if p.endswith("/run")]
            self.assertEqual(ran, ["brief", "market"])
            self.assertEqual(calls[0][0], "/api/new")
            self.assertIn("implants focus", calls[0][1]["notes"])
            self.assertEqual(hq.q1("SELECT ge_slug FROM clients WHERE id=?", cl["id"])["ge_slug"], "ge-clinic")
            self.assertIn("<!-- ge:ge-clinic -->", self.c.call(f"/api/agency/runs/{run2['id']}/output")[1]["text"])
            st = {s["name"]: s["state"] for s in self.c.call(f"/api/agency/projects/{o['projects'][0]}")[1]["steps"]}
            self.assertEqual(st["Market + local competitors"], "done")
            self.assertEqual(st["Funnel + media plan"], "now")
        finally:
            hq.GE_URL = old
            srv.shutdown()

    def test_review_fixes_offers_drafts_isolation(self):
        # stale headless-edit offer is withdrawn when the Edit step is done by hand
        _, cl = self.c.call("/api/agency/clients", {"name": "Fix Co"})
        _, o = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "reel", "qty": 1}]})
        pid = o["projects"][0]
        self.c.call(f"/api/agency/projects/{pid}/link", {"rs_path": "creator/adex/projects/fix-co"})
        steps = self.c.call(f"/api/agency/projects/{pid}")[1]["steps"]
        for s in steps[:3]:
            self.c.call(f"/api/agency/steps/{s['id']}", {"state": "done", "note": "done by me"})
        title = "Headless edit on PC: Reel"
        offer = [a for a in hq.q("SELECT * FROM actions WHERE title=? AND status='needs_you'", title)
                 if f'"project_id": {pid},' in a["payload"]]
        self.assertEqual(len(offer), 1)
        self.c.call(f"/api/agency/steps/{steps[3]['id']}", {"state": "done", "note": "edited by hand"})
        self.assertEqual(hq.q1("SELECT status FROM actions WHERE id=?", offer[0]["id"])["status"], "cancelled")
        # run_handler re-checks: an edit_session action for a project whose Edit step moved on does nothing
        before = hq.q1("SELECT COUNT(*) n FROM jobs WHERE project_id=? AND kind='edit_session'", pid)["n"]
        hq.run_handler("adex", {"title": "x", "payload": json.dumps({"queue_job": {"project_id": pid, "kind": "edit_session"}})})
        self.assertEqual(hq.q1("SELECT COUNT(*) n FROM jobs WHERE project_id=? AND kind='edit_session'", pid)["n"], before)
        # a headless edit finishing on a non-"Edit" pc step (static → Design) must not close that step
        _, o2 = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "static", "qty": 1}]})
        p2 = o2["projects"][0]
        self.c.call(f"/api/agency/projects/{p2}/link", {"rs_path": "creator/adex/projects/fix-static"})
        st2 = self.c.call(f"/api/agency/projects/{p2}")[1]["steps"]
        self.c.call(f"/api/agency/steps/{st2[0]['id']}", {"state": "done"})
        job = {"id": hq.queue_job("adex", p2, "edit_session"), "project_id": p2, "kind": "edit_session", "progress": 0}
        hq.job_finished("adex", job, True, {}, "draft ready")
        self.assertEqual(self.c.call(f"/api/agency/projects/{p2}")[1]["steps"][1]["state"], "now")
        # cancelling a running PC job works; a finished one is 409
        jid = hq.queue_job("adex", p2, "precheck")
        hq.ex("UPDATE jobs SET status='running', worker='pc' WHERE id=?", jid)
        self.assertEqual(self.c.call(f"/api/agency/jobs/{jid}", {})[0], 200)
        self.assertEqual(self.c.call(f"/api/agency/jobs/{jid}", {})[0], 409)
        self.assertIn(jid, self.worker_call("/heartbeat")[1]["cancel"])
        # the good draft stays reachable while a redo fails
        fake("ok")
        _, o3 = self.c.call("/api/agency/orders", {"client_id": cl["id"], "lines": [{"sid": "static", "qty": 1}]})
        concept = self.c.call(f"/api/agency/projects/{o3['projects'][0]}")[1]["steps"][0]
        self.c.call(f"/api/agency/steps/{concept['id']}/run", {})
        good = self.run_now(concept["id"])
        self.c.call(f"/api/agency/steps/{concept['id']}/run", {"note": "redo"})
        fake("err")
        self.run_now(concept["id"])
        st = self.c.call(f"/api/agency/projects/{o3['projects'][0]}")[1]["steps"][0]
        self.assertEqual((st["run"]["status"], st["draft"]["id"]), ("failed", good["id"]))
        fake("ok")
        # another workspace cannot run or cancel our steps
        other = Client(self.base)
        other.call("/api/login", {"email": "other@test.local", "password": TEST_PW})
        self.assertEqual(other.call(f"/api/agency/steps/{concept['id']}/run", {})[0], 404)
        rid = self.c.call(f"/api/agency/steps/{concept['id']}/run", {})[1]["id"]
        self.assertEqual(other.call(f"/api/agency/runs/{rid}/cancel", {})[0], 409)
        self.assertEqual(hq.q1("SELECT status FROM runs WHERE id=?", rid)["status"], "queued")
        # a Stop that lands after the model answered wins: nothing saved, step does not move
        r = hq.q1("SELECT * FROM runs WHERE id=?", rid)
        hq.ex("UPDATE runs SET status='cancelled' WHERE id=?", rid)
        hq.run_done(r, "# late draft text that must not be saved", None, 3)
        self.assertEqual(hq.q1("SELECT status FROM runs WHERE id=?", rid)["status"], "cancelled")
        self.assertFalse(hq.run_out_path("adex", rid).exists())
        hq.ex("UPDATE jobs SET status='cancelled' WHERE project_id IN (?,?) AND status='queued'", pid, p2)  # no leftovers

    def test_zz_login_rate_limit(self):  # runs last: locks 127.0.0.1 for 10 min
        x = Client(self.base)
        codes = [x.call("/api/login", {"email": "owner@test.local", "password": "wrong"})[0] for _ in range(6)]
        self.assertEqual(codes[:5], [401] * 5)
        self.assertEqual(codes[5], 429)
        self.assertEqual(x.call("/api/login", {"email": "owner@test.local", "password": TEST_PW})[0], 429)


if __name__ == "__main__":
    unittest.main()
