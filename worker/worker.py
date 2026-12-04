#!/usr/bin/env python
"""Adex HQ · Studio Worker (M2a, 3 Dec 2026) — runs on the PC, next to Reel Studio.

Polls HQ (outbound HTTPS only; no port is opened on the PC), claims a job, runs a FIXED Reel Studio command list in the
project's tool folder, streams progress to the HQ feed, uploads the result (sheet / final mp4 / review pack) and reports.

  python adex-hq/worker/worker.py               # run (Ctrl+C to stop); start_worker.bat does the same
  python adex-hq/worker/worker.py --once        # claim one job (if any), run it, exit
  python adex-hq/worker/worker.py --check       # config + HQ reachable + token valid, then exit

Safety: only the 6 job kinds below exist. HQ sends a kind + a project folder; the folder must be inside
REEL_WORKSPACE (C:\\content-creation) and contain a Reel Studio project. No other command can be run from HQ.
Honours REEL_CONCURRENCY (default 50 %) and HQ "Stop all" / Reel Studio pause (the running job is stopped).
Config: HQ_URL (default https://hq.189-72-147-188.sslip.io), token in adex-hq/worker/.token (deploy.py worker-setup).
Stdlib only.

M2b (4 Dec 2026) · edit_session = a headless Claude Code session (`claude -p`, his subscription) that edits the project
with the Reel Studio pipeline up to a DRAFT render. Fixed prompt (below) + the owner's notes; tools limited to file
edits inside the project, Reel Studio skills and `python` / `ffmpeg` / `ffprobe` commands. It never renders the
final, posts, uploads or spends (no paid generation). HQ then queues proofs → your approval → final render.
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
CLAUDE_CMD = json.loads(os.environ["WORKER_CLAUDE_CMD"]) if os.environ.get("WORKER_CLAUDE_CMD") else None
SESSION_TIMEOUT = int(os.environ.get("WORKER_SESSION_TIMEOUT", 5 * 3600))
# --restricted: user/project settings (their broad allow rules, extra dirs, hooks) are ignored, file tools are confined to
# the project folder (+ read-only Reel Studio engine), and shell commands run only when they match ALLOW below.
SESSION_TOOLS = "Read,Write,Edit,Glob,Grep,Skill,Agent,TodoWrite,Bash,PowerShell"
SECRET_ENV = ("KEY", "TOKEN", "SECRET", "PASSWORD", "CREDENTIAL")
KEEP_ENV = ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY")  # the session's own Claude login, if it comes from env


def posix_rule_path(p: Path):
    """Claude Code matches Windows paths as /c/... ; '//' = absolute in permission rules."""
    s = p.as_posix()
    return "//" + (s[0].lower() + s[2:] if len(s) > 1 and s[1] == ":" else s.lstrip("/"))


def session_rules():
    pk = PACK.as_posix()
    allow = []
    for sh in ("Bash", "PowerShell"):
        for py in ("python", "python3", "py"):
            allow.append(f"{sh}({py} {pk}/tools/*)")  # $PACK forms are always denied by the CLI (unexpandable)
        allow += [f"{sh}(ffprobe *)"]  # ffmpeg itself is run by the Reel Studio tools, not directly
    deny = [f"{sh}(*{x}*)" for sh in ("Bash", "PowerShell")
            for x in ("..", "curl", "wget", "Invoke-WebRequest", "git ", "toolvideo.py")]  # compound commands: each part is checked
    # Edit(...) rules cover every file-writing tool. --restricted already blocks writes outside the project folder;
    # these also keep the engine and the delivered versions/ and final/ untouched.
    deny += [f"Edit({posix_rule_path(PACK)}/**)", "Edit(./versions/**)", "Edit(./final/**)",
             "Edit(../versions/**)", "Edit(../final/**)"]
    return allow, deny


SKILLS = ("reel-edit", "ad-edit", "vlog-edit", "promo-edit")
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".mkv", ".mts", ".avi", ".webm"}
SESSION_PROMPT = """You are running HEADLESS from Adex HQ: nobody is watching and nobody can answer questions.

Project folder (Reel Studio project; footage in raw/, scripts / logos / references in reference/): {root}
Task: edit this project with the Reel Studio pipeline (follow {pack}/docs/pipeline.md) using the reel-studio:{skill}
skill — up to a DRAFT render.

Rules
* The workspace and channel rules are pasted at the end of this message. Channel rules win.
* You can only touch files inside this project folder; the Reel Studio engine ({pack}) is read-only. Shell commands
  run only as  python {pack}/tools/<tool>.py …  with that exact absolute path (skills write $PACK — replace it
  yourself; $PACK, "..", and anything else are denied) or ffprobe. Never overwrite versions/ or final/ (also denied).
* Never ask questions. Where intake would ask, pick the safest choice the rules allow and write every choice in
  review/hq_session_notes.md under "Assumptions".
* Never run the final render, never mux a final, never post, upload or send anything, never use paid generation
  (genvideo / Google Flow / ElevenLabs / Omni / Higgsfield). If a visual needs it, leave a placeholder and list it
  under "Needs Saurabh" in review/hq_session_notes.md.
* Write only inside this project folder (shared assets may be read). Never overwrite versions/ or final/.
* Do not skip asset-plan or cut-audit. The final review is done later by a DIFFERENT model — not by you.
* Finish with: python {pack}/tools/precheck.py work/edit.json --json review/precheck.json, then a draft render
  (python {pack}/tools/build.py work/edit.json --render --quality draft).
* Your last message: 5–10 lines — what you did, the assumptions, what needs Saurabh.

Owner notes for this edit (follow them): {notes}

----- rules -----
{rules}
"""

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
def tool_root(rs_path, need_edit=True):
    """Validate the project folder (inside the workspace) and return where Reel Studio tools run."""
    p = (WORKSPACE / rs_path).resolve()
    if WORKSPACE not in p.parents or not p.is_dir():
        raise RuntimeError(f"project folder not found inside {WORKSPACE}: {rs_path}")
    r = subprocess.run([PY, str(TOOLS / "layout.py"), "root", str(p)], capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    root = Path(r.stdout.strip().splitlines()[-1]) if r.returncode == 0 and r.stdout.strip() else p
    if need_edit and not (root / "work" / "edit.json").exists():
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


def claude_cmd():
    if CLAUDE_CMD:
        return list(CLAUDE_CMD)
    exe = shutil.which("claude")
    if not exe:
        raise RuntimeError("claude CLI not found on PATH (Claude Code must be installed on this PC)")
    return [exe]


def has_footage(project, root):
    for d in {project / "raw", root / "raw"}:
        if d.is_dir() and any(f.suffix.lower() in VIDEO_EXT for f in d.rglob("*") if f.is_file()):
            return True
    return False


def short_tool(block):
    name, inp = block.get("name", "?"), block.get("input") or {}
    detail = inp.get("command") or inp.get("skill") or inp.get("file_path") or inp.get("pattern") or inp.get("description") or ""
    detail = Path(detail).name if name in ("Read", "Write", "Edit") and detail else str(detail)
    return f"{name} {detail[:120]}".strip()


def run_session(hq, job, stop_flag):
    """Headless Claude Code edit up to a draft render. Returns (ok, message, result)."""
    params = job["params"]
    project = (WORKSPACE / params.get("rs_path", "")).resolve()
    root = tool_root(params.get("rs_path", ""), need_edit=False)
    if not has_footage(project, root):
        return False, "no footage in raw/ yet — drop the clips there first", {}
    skill = params.get("skill") if params.get("skill") in SKILLS else "reel-edit"
    notes = str(params.get("notes") or "none")[:2000]
    rules = []
    parts = Path(params.get("rs_path", "")).parts
    files = [WORKSPACE / "RULES.md"] + ([WORKSPACE / "assets" / "brand" / parts[1] / "RULES.md"] if len(parts) > 1 else [])
    for f in files:
        if f.is_file():
            rules.append(f"## {f.relative_to(WORKSPACE)}\n{f.read_text(encoding='utf-8', errors='replace')[:15000]}")
    prompt = SESSION_PROMPT.format(root=root.as_posix(), pack=PACK.as_posix(), ws=WORKSPACE.as_posix(), skill=skill, notes=notes,
                                   rules="\n\n".join(rules) or "(none found)")
    draft = root / "work" / "visual_draft.mp4"
    draft_before = draft.stat().st_mtime if draft.exists() else 0
    (root / "review").mkdir(exist_ok=True)
    trace = root / "review" / f"hq_session_{job['id']}.jsonl"
    summary = root / "review" / f"hq_session_{job['id']}.md"
    allow, deny = session_rules()
    cmd = claude_cmd() + ["-p", "--restricted", "--output-format", "stream-json", "--verbose", "--model", "opus",
                          "--permission-mode", "acceptEdits", "--tools", SESSION_TOOLS, "--strict-mcp-config",
                          "--plugin-dir", str(PACK), "--add-dir", str(PACK), "--max-turns", "400",
                          "--allowedTools", *allow, "--disallowedTools", *deny]
    # no API keys for paid generation in the session's environment
    env = {k: v for k, v in os.environ.items() if k in KEEP_ENV or not any(x in k.upper() for x in SECRET_ENV)}
    env.update(PACK=str(PACK), REEL_WORKSPACE=str(WORKSPACE), PYTHONUTF8="1",
               REEL_CONCURRENCY=os.environ.get("REEL_CONCURRENCY", "50%"))
    log(f"  headless {skill} session in {root}")
    proc = subprocess.Popen(cmd, cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    proc.stdin.write(prompt)
    proc.stdin.close()
    t0, last_sent, turns, final = time.time(), 0.0, 0, None
    def watch():  # Stop all / cancel / time limit → kill the session even while it is silent
        while proc.poll() is None:
            if stop_flag.wait(2) or time.time() - t0 > SESSION_TIMEOUT:
                stop_flag.set()
                kill(proc)
                return
    threading.Thread(target=watch, daemon=True).start()
    try:
        with open(trace, "w", encoding="utf-8") as tf:
            for line in proc.stdout:
                tf.write(line)
                if stop_flag.is_set():
                    kill(proc)
                    break
                try:
                    m = json.loads(line)
                except ValueError:
                    continue
                msg = None
                if m.get("type") == "assistant":
                    turns += 1
                    for blk in (m.get("message") or {}).get("content") or []:
                        if blk.get("type") == "tool_use":
                            msg = short_tool(blk)
                        elif blk.get("type") == "text" and blk.get("text", "").strip():
                            msg = blk["text"].strip().splitlines()[0]
                elif m.get("type") == "result":
                    final = m
                if msg and time.time() - last_sent > 5:
                    mins = int((time.time() - t0) / 60)
                    try:
                        hq.call(f"/jobs/{job['id']}/progress", {"progress": 0, "message": f"{mins} min · turn {turns} · {msg[:200]}"})
                    except (urllib.error.URLError, OSError):
                        pass
                    last_sent = time.time()
        proc.wait()
    finally:
        if proc.poll() is None:
            kill(proc)
    if stop_flag.is_set():
        return False, "stopped from HQ (or took longer than the time limit)", {}
    if not final:
        return False, f"session ended without a result (exit {proc.returncode}) — see review/{trace.name}", {}
    text = str(final.get("result") or "").strip()
    usd = final.get("total_cost_usd")
    summary.write_text(f"# Headless edit · job {job['id']}\n\nskill: {skill} · turns: {final.get('num_turns')} · "
                       f"minutes: {int((time.time() - t0) / 60)} · usd (subscription estimate): {usd}\n\n{text}\n",
                       encoding="utf-8")
    res = {"summary_local": str(summary), "turns": final.get("num_turns"), "usd": usd}
    u = hq.upload(job["id"], summary)
    if u:
        res["summary"] = u
    for name in ("hq_session_notes.md", "precheck.json"):
        u = hq.upload(job["id"], root / "review" / name)
        if u:
            res[name.split(".")[0]] = u
    if final.get("is_error") or final.get("subtype") not in (None, "success"):
        return False, f"session error: {text[:200]}", res
    if not (root / "work" / "edit.json").exists():
        return False, "session finished but there is no work/edit.json", res
    if not draft.exists() or draft.stat().st_mtime <= draft_before:
        return False, "session finished without a new draft render (work/visual_draft.mp4)", res
    u = hq.upload(job["id"], draft)
    if u:
        res["draft"] = u
    return True, (text.splitlines() or ["draft ready"])[0][:200], res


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
        if job["kind"] == "edit_session":
            ok, msg, res = run_session(hq, job, stop_flag)
        else:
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
