"""PC → VPS deploy for Adex HQ + Growth Engine (3 Dec 2026). Same pattern as TraderMindX: ssh key login, tar over stdin.

  python deploy/deploy.py                tests + UI build, ship code, restart services (VPS data kept)
  python deploy/deploy.py --setup        first time / config change: also run setup_vps.sh (user, env, services, route)
  python deploy/deploy.py --with-data    also copy the PC's growth-engine/products (incl. input docs) — first time only;
                                         afterwards the VPS is the source of truth for products
  python deploy/deploy.py status         services, health, last log lines
  python deploy/deploy.py pull           VPS products + playbook drafts + latest DB backup → adex-hq/vps-pull/
  python deploy/deploy.py set-password --email you@x   prints the ONE command you run yourself to create your login
  python deploy/deploy.py claude-login   prints the command to sign Claude in for the Growth Engine (you do /login)
  python deploy/deploy.py worker-setup   creates the PC Studio Worker token on the VPS and saves it to worker/.token
                                         (never printed); re-running replaces the old token
"""
import argparse
import io
import subprocess
import sys
import tarfile
from pathlib import Path

HOST = "root@189.72.147.188"
BASE = "/opt/adex-hq"
URL = "https://hq.189-72-147-188.sslip.io"
HQ = Path(__file__).resolve().parent.parent
GE = HQ.parent / "growth-engine"
GE_DOCS = ["README.md", "CLAUDE.md"]
GE_DIRS = ["dashboard", "prompts", "playbooks", "templates", "docs"]


def ssh(cmd, data=None, timeout=600, check=True):
    r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", HOST, cmd], input=data,
                       capture_output=True, timeout=timeout)
    if check and r.returncode:
        sys.exit(f"ssh failed ({r.returncode}): {r.stderr.decode(errors='replace')[-800:]}")
    return r.stdout.decode(errors="replace") + r.stderr.decode(errors="replace")


def tar(files):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as t:
        for arc, path in files:
            t.add(str(path), arcname=arc)
    return buf.getvalue()


def tree(root, sub, arc_prefix="", skip=()):
    out = []
    for p in sorted((root / sub).rglob("*")):
        rel = p.relative_to(root).as_posix()
        if p.is_file() and "__pycache__" not in rel and not any(s in rel for s in skip):
            out.append((arc_prefix + rel, p))
    return out


def app_files():
    """HQ server code: everything in server/ except tests (hq.py reads server/prompts/engine.md at run time)."""
    return tree(HQ, "server", skip=("/test_",)) + tree(HQ, "dist") + tree(HQ, "deploy")


def ge_files(with_data=False):
    """Growth Engine code: EVERY top-level .py (ge.py imports grab.py — a fixed list missed it, 4–18 Dec crash loop)."""
    files = [(p.name, p) for p in sorted(GE.glob("*.py"))]
    files += [(n, GE / n) for n in GE_DOCS if (GE / n).exists()]
    for d in GE_DIRS:
        files += tree(GE, d)
    if with_data:
        files += tree(GE, "products", skip=("/versions/", "run.log"))
    return files


def checks():
    r = subprocess.run([sys.executable, "-m", "unittest", "server/test_hq.py", "deploy/test_deploy.py"], cwd=HQ)
    if r.returncode:
        sys.exit("HQ tests failed: nothing deployed.")
    r = subprocess.run("npm run build", cwd=HQ, shell=True)
    if r.returncode:
        sys.exit("UI build failed: nothing deployed.")


def deploy(setup=False, with_data=False, skip_checks=False):
    if not skip_checks:
        checks()
    app, ge = app_files(), ge_files(with_data)
    ssh(f"mkdir -p {BASE}/app {BASE}/ge && rm -rf {BASE}/app/dist && tar --no-same-owner -x -C {BASE}/app",
        data=tar(app))
    ssh(f"tar --no-same-owner -x -C {BASE}/ge && (id adexhq >/dev/null 2>&1 && chown -R adexhq:adexhq {BASE} || true)",
        data=tar(ge))
    print(f"shipped HQ {len(app)} files + Growth Engine {len(ge)} files → {HOST}:{BASE}")
    if setup:
        print(ssh(f"bash {BASE}/app/deploy/setup_vps.sh", timeout=900))
    else:
        print(ssh("systemctl restart adexhq-ge adexhq; true"))
    stay_up()


STAY_UP = ("a=$(systemctl show -p InvocationID --value {u}); sleep 15; "
           "b=$(systemctl show -p InvocationID --value {u}); s=$(systemctl is-active {u}); "
           "if [ \"$s\" = active ] && [ \"$a\" = \"$b\" ]; then echo \"{u} up\"; else echo \"{u} NOT UP ($s)\"; exit 1; fi")


def stay_up():
    """A unit with Restart=always looks 'active' between crashes — check it is still the SAME run 15 s later
    (longer than RestartSec=10), else show the log and fail the deploy."""
    bad = []
    for unit in ("adexhq", "adexhq-ge"):
        r = subprocess.run(["ssh", "-o", "BatchMode=yes", HOST, STAY_UP.format(u=unit)], capture_output=True, text=True)
        print(r.stdout.strip())
        if r.returncode:
            bad.append(unit)
    if bad:
        log = "hq.log" if bad[0] == "adexhq" else "ge.log"
        print(ssh(f"tail -n 20 {BASE}/data/{log}", check=False))
        sys.exit(f"deploy shipped but {', '.join(bad)} keeps crashing — see log above.")


def status():
    print(ssh(f"systemctl is-active adexhq adexhq-ge adexhq-backup.timer; echo; "
              f"curl -s -o /dev/null -w 'health %{{http_code}}\\n' http://10.0.1.1:18797/api/health; "
              f"tail -n 15 {BASE}/data/hq.log 2>/dev/null; echo ---; tail -n 15 {BASE}/data/ge.log 2>/dev/null; "
              f"ls -1 {BASE}/backups 2>/dev/null | tail -3; true", check=False))


def pull():
    r = subprocess.run(["ssh", "-o", "BatchMode=yes", HOST,
                        f"cd {BASE} && tar -c --exclude='*/versions/*' ge/products ge/playbooks/industries/_drafts "
                        f"$(ls -1 backups/hq-*.sqlite 2>/dev/null | tail -1)"], capture_output=True, timeout=300)
    if r.returncode:
        sys.exit(r.stderr.decode(errors="replace")[-300:])
    dest = HQ / "vps-pull"
    dest.mkdir(exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(r.stdout)) as t:
        t.extractall(dest, filter="data")
    print(f"pulled → {dest}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", nargs="?", default="deploy", choices=["deploy", "status", "pull", "set-password", "claude-login", "worker-setup"])
    ap.add_argument("--setup", action="store_true")
    ap.add_argument("--with-data", action="store_true")
    ap.add_argument("--skip-checks", action="store_true")
    ap.add_argument("--email")
    a = ap.parse_args()
    if a.cmd == "deploy":
        deploy(a.setup, a.with_data, a.skip_checks)
    elif a.cmd == "status":
        status()
    elif a.cmd == "pull":
        pull()
    elif a.cmd == "worker-setup":
        out = ssh(f"sudo -u adexhq env HQ_DB={BASE}/data/hq.sqlite python3 {BASE}/app/server/hq.py worker-token --name pc")
        tok = out.strip().splitlines()[-1].strip() if out.strip() else ""
        if len(tok) < 30:
            sys.exit("worker token was not created")
        f = HQ / "worker" / ".token"
        f.write_text(tok, encoding="utf-8")
        print(f"worker token saved to {f} (not shown). Start the worker: adex-hq\worker\start_worker.bat")
    elif a.cmd == "set-password":
        email = a.email or "you@example.com"
        print("Run this yourself (it asks for the password on the VPS; it is stored hashed, never shown):\n")
        print(f'ssh -t {HOST} "sudo -u adexhq env HQ_DB={BASE}/data/hq.sqlite python3 {BASE}/app/server/hq.py '
              f'set-password --email {email}"')
        print(f"\nThen open {URL} and sign in.")
    else:
        print("Run this yourself, then type /login inside Claude and sign in with your account:\n")
        print(f'ssh -t {HOST} "sudo -u adexhq -H env HOME={BASE}/home {BASE}/home/.local/bin/claude"')


if __name__ == "__main__":
    main()
