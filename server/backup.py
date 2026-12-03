"""Daily SQLite backup (safe while HQ runs): python server/backup.py [--keep 14]. Run by adexhq-backup.timer on the VPS."""
import argparse
import datetime as dt
import os
import sqlite3
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
DB = Path(os.environ.get("HQ_DB", APP / "data" / "hq.sqlite"))
DEST = Path(os.environ.get("HQ_BACKUPS", APP.parent / "backups"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", type=int, default=14)
    a = ap.parse_args()
    DEST.mkdir(parents=True, exist_ok=True)
    out = DEST / f"hq-{dt.date.today().isoformat()}.sqlite"
    src, dst = sqlite3.connect(DB), sqlite3.connect(out)
    with dst:
        src.backup(dst)
    src.close()
    dst.close()
    os.chmod(out, 0o600)
    olds = sorted(DEST.glob("hq-*.sqlite"))[:-a.keep]
    for p in olds:
        p.unlink()
    print(f"backup {out} ({out.stat().st_size} bytes), removed {len(olds)} old")


if __name__ == "__main__":
    main()
