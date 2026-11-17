"""Download Kokoro's pinned files (REQ-0044) into runtime/models/kokoro, each in its own folder named by its record.

    .venv/Scripts/python.exe scripts/get_kokoro.py [--runtime DIR] [--only RECORD_ID ...] [--force]

The pins are the shipped store.voices records (data/seed/voices: voice_model and voice_pack): a download that is not
exactly the pinned size and SHA-256, or a model without the duration output word timing needs, is refused and nothing
is kept. A file already there that matches its pin is left as it is unless --force. Nothing here uses a graphics card:
the duration check opens the model on onnxruntime's CPU provider.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))

from synapse_hud.core.voice import models  # noqa: E402

SEED = HERE / "data" / "seed" / "voices"


def shipped():
    records = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(SEED.glob("*.json"))]
    return models.pins(records)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--runtime", type=Path, default=HERE / "runtime")
    parser.add_argument("--only", nargs="*", default=None, help="record ids (voice_model.fp32, voice_pack.v1_0, ...)")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args(argv)
    folder, pins, failed = models.root(args.runtime), shipped(), 0
    for rid, rec in sorted(pins.items()):
        if args.only is not None and rid not in args.only:
            continue
        path = models.path_of(folder, rec)
        if not args.force and models.check(path, rec["fields"]) is None:
            print(f"{rid}: {path} already matches its pin")
            continue
        try:
            got = models.fetch(folder, rec)
        except (models.ModelError, OSError) as e:
            failed += 1
            print(f"{rid}: refused: {e}")
            continue
        print(f"{rid}: {got} from {rec['fields']['url']} ({rec['fields']['size']} bytes, sha256 matches)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
