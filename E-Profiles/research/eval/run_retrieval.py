#!/usr/bin/env python3
"""Score context-pack retrieval against research/eval/retrieval-v0.json (hit@3, recall@8)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import eprofiles as ep  # noqa: E402


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else "retrieval-v0"
    spec = json.loads((ROOT / "research" / "eval" / f"{name}.json").read_text("utf-8"))
    rows, hits3, recall = [], 0, []
    for item in spec["queries"]:
        pack = ep.context(item["q"], item["engineers"], limit=8, max_chars=20000)
        ids = [m["id"] for m in pack["matches"]]
        rel = set(item["relevant"])
        h3 = bool(rel & set(ids[:3]))
        hits3 += h3
        recall.append(len(rel & set(ids)) / len(rel))
        rows.append({"q": item["q"], "hit@3": h3, "recall@8": round(recall[-1], 2), "top3": ids[:3]})
    out = {"queries": len(rows), "hit@3": f"{hits3}/{len(rows)}",
           "mean_recall@8": round(sum(recall) / len(recall), 2), "rows": rows}
    print(json.dumps(out, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
