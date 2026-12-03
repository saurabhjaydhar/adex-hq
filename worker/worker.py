#!/usr/bin/env python
"""Adex HQ · Studio Worker (M2a, 3 Dec 2026) — runs on the PC, next to Reel Studio.

Polls HQ (outbound HTTPS only; no port is opened on the PC), claims a job, runs a FIXED Reel Studio command list in the
project's tool folder, streams progress to the HQ feed, uploads the result (sheet / final mp4 / review pack) and reports.

  python adex-hq/worker/worker.py               # run (Ctrl+C to stop); start_worker.bat does the same
  python adex-hq/worker/worker.py --once        # claim one job (if any), run it, exit
  python adex-hq/worker/worker.py --check       # config + HQ reachable + token valid, then exit

Safety: only the 5 job kinds below exist. HQ sends a kind + a project folder; the folder must be inside
REEL_WORKSPACE (C:\\content-creation) and contain a Reel Studio project. No other command can be run from HQ.
Honours REEL_CONCURRENCY (default 50 %) and HQ "Stop all" / Reel Studio pause (the running job is stopped).
Config: HQ_URL (default https://hq.189-72-147-188.sslip.io), token in adex-hq/worker/.token (deploy.py worker-setup).
Stdlib only.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKSPACE = Path(os.environ.get("REEL_WORKSPACE", HERE.parent.parent)).resolve()
PACK = Path(os.environ.get("PACK", WORKSPACE / "reel-studio" / "engine")).resolve()
TOOLS = PACK / "tools"
HQ_URL = os.environ.get("HQ_URL", "https://hq.189-72-147-188.sslip.io").rstrip("/")
TOKEN_FILE = HERE / ".token"
NAME = os.environ.get("WORKER_NAME", "pc")
PY = sys.executable
LOG = HERE / "worker.log"

for s in (sys.stdout, sys.stderr):
    try:
        s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def log(msg):
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')}  {msg}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


class HQ:
    def __init__(self):
        if not TOKEN_FILE.exists():
            raise SystemExit(f"no worker token: run  python adex-hq/deploy/deploy.py worker-setup")
        self.tok = TOKEN_FILE.read_text(encoding="utf-8").strip()

    def call(self, path, body=None, raw=None, headers=None, timeout=30):
        h = {"Authorization": f"Bearer {self.tok}", **(headers or {})}
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        if raw is None and body is not None:
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(HQ_URL + "/api/worker" + path, data=data, headers=h, method="POST")
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")

    def upload(self, job_id, path: Path):
        if not path.is_file():
            return None
        if path.stat().st_size > 200 * 1024 * 1024:
            log(f"  skip upload (>200 MB): {path.name}")
            return None
        r = self.call("/files", raw=path.read_bytes(), headers={"X-Job": str(job_id), "X-Name": path.name,
                                                                 "Content-Type": "application/octet-stream"}, timeout=600)
        return r.get("url")


# ---------------------------------------------------------------- project + commands
def tool_root(rs_path):
    """Validate the project folder (inside the workspace) and return where Reel Studio tools run."""
    p = (WORKSPACE / rs_path).resolve()
    if WORKSPACE not in p.parents or not p.is_dir():
        raise RuntimeError(f"project folder not found inside {WORKSPACE}: {rs_path}")
    r = subprocess.run([PY, str(TOOLS / "layout.py"), "root", str(p)], capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    root = Path(r.stdout.strip().splitlines()[-1]) if r.returncode == 0 and r.stdout.strip() else p
    if not (root / "work" / "edit.json").exists():
        raise RuntimeError(f"no work/edit.json in {root}")
    return root


def next_version(root):
    vroot = root / "versions"
    n = 1
    while (vroot / f"v{n}").exists():
        n += 1
    return f"v{n}"


def plan(kind, root, params):
    """Fixed command lists per job kind (list of (label, argv)). Nothing else can be run."""
    edit = "work/edit.json"
    t = lambda name: str(TOOLS / name)  # noqa: E731
    if kind == "precheck":
        return [("precheck", [PY, t("precheck.py"), edit, "--json", "review/precheck.json"])]
    if kind == "proofs":
        return [("precheck", [PY, t("precheck.py"), edit, "--json", "review/precheck.json"]),
                ("proofs", [PY, t("proofs.py"), edit])]
    if kind == "render_draft":
        return [("draft render", [PY, t("build.py"), edit, "--render", "--quality", "draft"])]
    if kind == "render_final":
        return [("precheck", [PY, t("precheck.py"), edit, "--json", "review/precheck.json"]),
                ("final render", [PY, t("build.py"), edit, "--render", "--quality", "final"]),
                ("mix", [PY, t("audio.py"), "mix", edit]),
                ("mux", [PY, t("audio.py"), "mux", "work/visual.mp4", "work/mix.wav", "out/final.mp4"]),
                ("loudness", [PY, t("audio.py"), "measure", "out/final.mp4"])]
    if kind == "review_pack":
        video = params.get("video") or "out/final.mp4"
        if not re.fullmatch(r"[\w./-]+\.mp4", video) or ".." in video:
            video = "out/final.mp4"
        n = 1
        while (root / "review" / f"round_{n}").exists():
            n += 1
        return [("review pack", [PY, t("review_pack.py"), edit, video, "-o", f"review/round_{n}"])]
    raise RuntimeError(f"unknown job kind {kind}")


PCT = re.compile(r"(\d{1,3}(?:\.\d+)?)\s?%")


def run_steps(hq, job, root, steps, stop_flag):
    env = {**os.environ, "PACK": str(PACK), "REEL_WORKSPACE": str(WORKSPACE),
           "REEL_CONCURRENCY": os.environ.get("REEL_CONCURRENCY", "50%"), "PYTHONUTF8": "1"}
    tail = []
    for i, (label, argv) in enumerate(steps):
        log(f"  [{i + 1}/{len(steps)}] {label}: {' '.join(Path(a).name if a.endswith('.py') else a for a in argv[1:])}")
        proc = subprocess.Popen(argv, cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                encoding="utf-8", errors="replace",
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        last_sent = 0.0
        for line in proc.stdout:
            line = line.rstrip()
            if line:
                tail = (tail + [line])[-30:]
            if stop_flag.is_set():
                kill(proc)
                return False, f"stopped from HQ during {label}", tail
            if time.time() - last_sent > 5:
                m = PCT.findall(line)
                within = min(99.0, float(m[-1])) if m else 0.0
                pct = int(100 * (i + within / 100) / len(steps))
                try:
                    hq.call(f"/jobs/{job['id']}/progress", {"progress": pct, "message": f"{label}: {line[-160:]}"})
                except (urllib.error.URLError, OSError):
                    pass
                last_sent = time.time()
        rc = proc.wait()
        if stop_flag.is_set():
            return False, f"stopped from HQ during {label}", tail
        if rc != 0:
            return False, f"{label} failed (exit {rc}): {(tail[-1] if tail else '')[:200]}", tail
    return True, "ok", tail


def kill(proc):
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
    else:
        proc.kill()


def finish_outputs(hq, job, root):
    """Upload what the creator needs to see; final renders also go to versions/vN (never overwrite)."""
    kind, res = job["kind"], {}
    if kind in ("precheck", "proofs", "render_final"):
        u = hq.upload(job["id"], root / "review" / "precheck.json")
        if u:
            res["precheck"] = u
    if kind == "proofs":
        u = hq.upload(job["id"], root / "review" / "proofs" / "sheet.jpg")
        if u:
            res["sheet"] = u
    if kind == "render_draft":
        u = hq.upload(job["id"], root / "work" / "visual_draft.mp4")
        if u:
            res["draft"] = u
    if kind == "render_final":
        final = root / "out" / "final.mp4"
        ver = next_version(root)
        dest = root / "versions" / ver
        dest.mkdir(parents=True, exist_ok=True)
        shutil.copy2(final, dest / "final.mp4")
        res.update(version=ver, final=f"versions/{ver}/final.mp4", local=str(dest / "final.mp4"))
        u = hq.upload(job["id"], final)
        if u:
            res["video"] = u
    if kind == "review_pack":
        rounds = sorted((root / "review").glob("round_*"), key=lambda p: p.stat().st_mtime)
        if rounds:
            res["pack"] = str(rounds[-1])
            for f in ("PACK.md", "sheet.jpg", "contact.jpg"):
                u = hq.upload(job["id"], rounds[-1] / f)
                if u:
                    res[f.split(".")[0].lower()] = u
    return res


def heartbeat_loop(hq, stop_flag, current):
    while True:
        try:
            r = hq.call("/heartbeat", {"info": {"host": os.environ.get("COMPUTERNAME", "pc"),
                                                "concurrency": os.environ.get("REEL_CONCURRENCY", "50%"),
                                                "job": current.get("id")}})
            if current.get("id") and (r.get("stop") or current["id"] in r.get("cancel", [])):
                if not stop_flag.is_set():
                    log("  HQ says stop → stopping the running job")
                stop_flag.set()
        except (urllib.error.URLError, OSError) as e:
            log(f"  heartbeat failed: {e}")
        time.sleep(10)


def run_job(hq, job, stop_flag, current):
    current["id"] = job["id"]
    stop_flag.clear()
    log(f"job #{job['id']} {job['kind']} · {job['params'].get('rs_path')}")
    ok, msg, res = False, "", {}
    try:
        root = tool_root(job["params"].get("rs_path", ""))
        ok, msg, tail = run_steps(hq, job, root, plan(job["kind"], root, job["params"]), stop_flag)
        if ok:
            res = finish_outputs(hq, job, root)
            msg = f"done{' → ' + res['version'] if res.get('version') else ''}"
        else:
            res = {"log_tail": tail[-12:]}
    except Exception as e:  # report every failure to HQ, never crash the worker
        msg = f"{type(e).__name__}: {e}"
    try:
        hq.call(f"/jobs/{job['id']}/done", {"ok": ok, "message": msg, "result": res})
    except (urllib.error.URLError, OSError) as e:
        log(f"  could not report result: {e}")
    log(f"job #{job['id']} {'OK' if ok else 'FAILED'}: {msg}")
    current["id"] = None


def main():
    ap = argparse.ArgumentParser(description="Adex HQ Studio Worker")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    hq = HQ()
    try:
        r = hq.call("/heartbeat", {"info": {"host": os.environ.get("COMPUTERNAME", "pc"), "starting": True}})
    except urllib.error.HTTPError as e:
        raise SystemExit(f"HQ refused the worker ({e.code}) — token wrong? run deploy.py worker-setup again")
    except (urllib.error.URLError, OSError) as e:
        raise SystemExit(f"HQ not reachable at {HQ_URL}: {e}")
    if a.check:
        print(f"OK · HQ {HQ_URL} · workspace tools {TOOLS} ({'found' if TOOLS.exists() else 'MISSING'}) · stop={r.get('stop')}")
        return
    log(f"Studio Worker '{NAME}' connected to {HQ_URL} · Reel Studio {PACK} · concurrency {os.environ.get('REEL_CONCURRENCY', '50%')}")
    stop_flag, current = threading.Event(), {"id": None}
    threading.Thread(target=heartbeat_loop, args=(hq, stop_flag, current), daemon=True).start()
    idle_note = 0.0
    while True:
        try:
            r = hq.call("/claim", {})
            job = r.get("job")
        except (urllib.error.URLError, OSError) as e:
            log(f"claim failed: {e}")
            job = None
            time.sleep(20)
        if job:
            run_job(hq, job, stop_flag, current)
            if a.once:
                return
            continue
        if a.once:
            print("no job queued")
            return
        if time.time() - idle_note > 1800:
            log("idle · waiting for jobs" + (" (HQ: stopped/paused)" if r.get("held") else ""))
            idle_note = time.time()
        time.sleep(6)


if __name__ == "__main__":
    main()
