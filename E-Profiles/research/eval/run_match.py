#!/usr/bin/env python3
"""Run research/eval/match-v0.json through research_papers.match and score it.
Writes research/eval/match-results-v0.json. Uses whatever retrieval backend is live (dense when
the embedding service answers) and records it."""
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import research_papers as rp  # noqa: E402

spec = json.loads((ROOT / "research" / "eval" / "match-v0.json").read_text("utf-8"))
rows, checks = [], {"direct_expected_hit": [0, 0], "no_unexpected_direct": [0, 0],
                    "negative_controls_excluded": [0, 0], "adjacent_expected_present": [0, 0],
                    "off_domain_empty": [0, 0]}
latencies = []
for t in spec["tasks"]:
    started = time.perf_counter()
    out = rp.match(t["task"], [r["role"] for r in t["roles"]], t["papers"] or None)
    latencies.append(round((time.perf_counter() - started) * 1000))
    for exp, got in zip(t["roles"], out["roles"]):
        tiers = {c["engineer_id"]: c["tier"] for c in got["candidates"]}
        direct = {e for e, tr in tiers.items() if tr == "direct"}
        for e in exp.get("expect_direct", []):
            checks["direct_expected_hit"][1] += 1
            checks["direct_expected_hit"][0] += e in direct
        checks["no_unexpected_direct"][1] += 1
        checks["no_unexpected_direct"][0] += not (direct - set(exp.get("expect_direct", [])))
        for e in exp.get("must_not_candidate", []):
            checks["negative_controls_excluded"][1] += 1
            checks["negative_controls_excluded"][0] += e not in tiers
        if exp.get("expect_any_adjacent"):
            checks["adjacent_expected_present"][1] += 1
            checks["adjacent_expected_present"][0] += bool(set(exp["expect_any_adjacent"]) & set(tiers))
        if exp.get("expect_none"):
            checks["off_domain_empty"][1] += 1
            checks["off_domain_empty"][0] += not tiers
        rows.append({"task": t["id"], "role": exp["role"], "candidates": tiers,
                     "records": {c["engineer_id"]: [r["id"] for r in c["records"]]
                                 for c in got["candidates"]},
                     "paper_linked_without_role_evidence": got["paper_linked_without_role_evidence"]})
res = {"run_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
       "retrieval": out["retrieval"], "latency_ms_per_task": latencies,
       "checks": {k: f"{v[0]}/{v[1]}" for k, v in checks.items()}, "rows": rows}
(ROOT / "research" / "eval" / "match-results-v0.json").write_text(
    json.dumps(res, indent=1, ensure_ascii=False) + "\n", "utf-8")
print(json.dumps({k: res[k] for k in ("retrieval", "latency_ms_per_task", "checks")}, indent=1))
for r in rows:
    print(r["task"], r["role"][:50], r["candidates"])
