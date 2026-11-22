#!/usr/bin/env python3
"""Write the text extractors and verifiers read for each collected paper version:
data/papers-text/<paper_id>/<version>.txt plus abstract.txt (gitignored, raw text).

The text is exactly what build_records.py matches quotes against (payload_text), so a quote
copied from these files (whitespace may differ) will pass the verbatim check.

python research/extract/paper_texts.py [paper_id ...]   (default: all in papers/index.json)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research" / "extract"))
from build_records import payload_text  # noqa: E402

OUT = ROOT / "data" / "papers-text"


def main(ids):
    ids = ids or json.loads((ROOT / "papers" / "index.json").read_text("utf-8"))["papers"]
    report = {}
    for pid in ids:
        latest = {}
        for path in (ROOT / "research" / "collection" / "papers" / pid).glob("*.jsonl"):
            for line in path.read_text("utf-8").splitlines():
                if line.strip():
                    env = json.loads(line)
                    if env["kind"] in ("paper_text", "paper_metadata"):
                        latest[env["upstream_id"]] = env  # append-only log: last wins
        out = OUT / pid
        out.mkdir(parents=True, exist_ok=True)
        files = []
        for env in latest.values():
            name = (env.get("arxiv_version") or "v?") + ".txt" if env["kind"] == "paper_text" \
                else "abstract.txt"
            text = payload_text(env)
            header = (f"# {env['canonical_url']}  (cite this url; {env['kind']}, "
                      f"published {env.get('published_at')})\n\n")
            (out / name).write_text(header + text, "utf-8")
            files.append({"file": f"data/papers-text/{pid}/{name}", "chars": len(text)})
        report[pid] = sorted(files, key=lambda f: f["file"])
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main(sys.argv[1:])
