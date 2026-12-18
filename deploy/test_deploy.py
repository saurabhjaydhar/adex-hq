"""Deploy file list must ship every local module the shipped code imports, and the files hq.py reads.

18 Dec 2026: ge.py imported grab.py (added 4 Dec) but deploy.py shipped a fixed list without it →
adexhq-ge crash-looped (ModuleNotFoundError) for ~12 days, 107k restarts.
"""
import ast
import importlib.util
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("hq_deploy", HERE / "deploy.py")
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)


def local_imports(py: Path, root: Path):
    """Top-level module names imported by py that exist as <root>/<name>.py or a package dir."""
    names = set()
    for node in ast.walk(ast.parse(py.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            names |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            names.add(node.module.split(".")[0])
    return {n for n in names if (root / f"{n}.py").exists() or (root / n / "__init__.py").exists()}


class ShippedImports(unittest.TestCase):
    def check(self, files, root, prefix=""):
        shipped = {arc for arc, _ in files}
        for arc, path in files:
            if not arc.endswith(".py"):
                continue
            here = path.parent
            for mod in local_imports(path, here):
                rel = (here / f"{mod}.py").relative_to(root).as_posix()
                pkg = (here / mod / "__init__.py").relative_to(root).as_posix()
                self.assertTrue(prefix + rel in shipped or prefix + pkg in shipped,
                                f"{arc} imports {mod} but deploy does not ship it")

    def test_growth_engine_imports_shipped(self):
        files = deploy.ge_files()
        self.assertIn("ge.py", {a for a, _ in files})
        self.check(files, deploy.GE)

    def test_hq_server_imports_and_prompt_shipped(self):
        files = [(a, p) for a, p in deploy.app_files() if a.startswith("server/")]
        arcs = {a for a, _ in files}
        self.assertIn("server/hq.py", arcs)
        self.assertIn("server/prompts/engine.md", arcs)  # hq.py reads it for headless engine steps
        self.assertFalse(any("/test_" in a for a in arcs), "tests should not ship")
        self.check(files, deploy.HQ)

    def test_ge_entrypoint_is_shipped(self):
        unit = (deploy.HQ / "deploy" / "adexhq-ge.service").read_text(encoding="utf-8")
        self.assertIn("ge.py serve", unit)
        self.assertIn("ge.py", {a for a, _ in deploy.ge_files()})


if __name__ == "__main__":
    unittest.main()
