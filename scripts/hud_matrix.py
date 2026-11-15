"""Write docs/generated/matrix.md from the shipped kind and tool records (ARC-0014). Never edit that file by hand.

The records are loaded into a temporary database, so nothing in runtime/ is read or changed. --check writes nothing
and exits 1 when the file differs from what the records give.
Run: .venv/Scripts/python.exe scripts/hud_matrix.py
"""
from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from synapse_hud.core.store import SEED, Store  # noqa: E402
from synapse_hud.service.matrix import markdown, matrix  # noqa: E402

TARGET = ROOT / "docs" / "generated" / "matrix.md"


def generate(seed=SEED):
    with tempfile.TemporaryDirectory(prefix="hud-matrix-") as tmp:
        with Store(Path(tmp) / "hud.db", assets=Path(tmp) / "assets") as store:
            store.load_seed(seed)
            return markdown(matrix(store))


def main(argv=None, out=print):
    parser = argparse.ArgumentParser(description="Write docs/generated/matrix.md from the records.")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    text = generate()
    current = TARGET.read_text(encoding="utf-8") if TARGET.exists() else None
    if args.check:
        out("matrix.md matches the records" if current == text else "matrix.md differs from the records")
        return 0 if current == text else 1
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(text, encoding="utf-8", newline="\n")
    out(f"wrote {TARGET.relative_to(ROOT).as_posix()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
