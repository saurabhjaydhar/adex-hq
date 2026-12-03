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
        self.c.call("/api/autopilot", {"stopped": False})
        time.sleep(3.5)
        stop.set()
        self.assertEqual(hq.q1("SELECT status FROM actions WHERE id=?", b["id"])["status"], "executed")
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

    def test_zz_login_rate_limit(self):  # runs last: locks 127.0.0.1 for 10 min
        x = Client(self.base)
        codes = [x.call("/api/login", {"email": "owner@test.local", "password": "wrong"})[0] for _ in range(6)]
        self.assertEqual(codes[:5], [401] * 5)
        self.assertEqual(codes[5], 429)
        self.assertEqual(x.call("/api/login", {"email": "owner@test.local", "password": TEST_PW})[0], 429)


if __name__ == "__main__":
    unittest.main()
