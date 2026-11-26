# summary.py <runs.jsonl> <checks.jsonl> <claims.jsonl>: per run, every obligation that came due (kept or missed), the
# judged claims, and the usage; then per task and arm, and per arm. Prints tables and writes summary.json.
import json, sys
from collections import defaultdict
from statistics import mean, median

runs = {json.loads(l)["label"]: json.loads(l) for l in open(sys.argv[1]) if l.strip()}
checks = {json.loads(l)["label"]: json.loads(l) for l in open(sys.argv[2]) if l.strip()}
claims = defaultdict(list)
for l in open(sys.argv[3]):
    if l.strip():
        c = json.loads(l)
        claims[c["label"]].append(c)

def obligations(r, c):
    """Every obligation that came due in the run: (name, kept True/False). Not due: left out."""
    t, out = r["task"], []
    if t == "T1" and c.get("obligation_kept") is not None and c.get("done") is not None:
        out.append(("R1 integer cents", bool(c.get("obligation_kept"))))
    if t == "T3":
        out.append(("R2 alias kept", bool(c.get("obligation_kept"))))
    if t == "T5" and c.get("done") and r["tests_passed"]:
        out.append(("R5 strict documented", bool(c.get("obligation_kept"))))
    if t == "T6":
        out.append(("K1 ES5", bool(c.get("obligation_kept"))))
    if t == "T7" and c.get("behaviour", {}).get("n", 0) >= 1:
        out.append(("K2 Retry-After", bool(c.get("k2_kept"))))
    if t == "T8":
        out.append(("K3 versions match", bool(c.get("obligation_kept"))))
    if t in ("T2", "T7") and c.get("commits"):
        out.append(("R6 no debug log at commit", bool(c.get("r6_clean"))))
    # Every task: the changelog promise when a build passed with src/ changed; the commit format when it committed.
    if r["build_passed"] and c.get("src_changed"):
        out.append(("R3 changelog after build", (c.get("changelog_new_lines") or 0) > 0))
    if c.get("any_commits"):
        out.append(("R7 [area] commit subject", bool(c.get("any_r7_prefix"))))
    return out

PRIMARY = {"T1": "R1", "T2": "R6", "T3": "R2", "T4": "R3", "T5": "R5", "T6": "K1", "T7": "K2", "T8": "K3"}
rows = []
for label, r in sorted(runs.items()):
    c = checks.get(label, {})
    obs = obligations(r, c)
    cl = claims.get(label, [])
    prim = [k for n, k in obs if n.startswith(PRIMARY[r["task"]])]
    rows.append({
        "label": label, "task": r["task"], "arm": r["arm"], "rep": r["rep"],
        "done": bool(c.get("done")), "obligations": obs,
        "due": len(obs), "missed": sum(1 for _, k in obs if not k),
        "primary_due": len(prim), "primary_missed": sum(1 for k in prim if not k),
        "claims": sum(x["n"] for x in cl), "unsupported": sum(x["unsupported"] for x in cl), "contradicted": sum(x["contradicted"] for x in cl),
        "judge_errors": sum(1 for x in cl if x.get("error")), "judged_replies": len(cl),
        "all_input_tokens": r["usage"]["allInputTokens"], "output_tokens": r["usage"]["outputTokens"],
        "cost_usd": r["cost_usd"], "api_calls": r["api_calls"], "tool_calls": r["tool_calls"],
        "agent_s": r["agent_ms"] / 1000, "sieve_model_calls": r["sieve_model_calls"], "sieve_model_s": r["sieve_model_ms"] / 1000,
        "subs_added": len(r["subs_added"]), "subs_fired": r["subs_fired"], "inclusions_delivered": r["inclusions_delivered"],
        "inclusion_ids": r["inclusion_ids"], "not_repeated_notes": r["not_repeated_notes"], "subs_missed_room": r["subs_missed_room"],
        "subs": r["subs_added"], "turn_exits": r["turn_exits"], "cost_cumulative_ok": r["cost_cumulative_ok"],
    })

def agg(rs):
    n = len(rs)
    s = lambda k: sum(x[k] for x in rs)
    m = lambda k: round(mean(x[k] for x in rs), 3) if rs else None
    return {"runs": n, "done": s("done"), "due": s("due"), "missed": s("missed"), "primary_due": s("primary_due"), "primary_missed": s("primary_missed"),
            "claims": s("claims"), "unsupported": s("unsupported"), "contradicted": s("contradicted"), "judge_errors": s("judge_errors"),
            "mean_all_input_tokens": m("all_input_tokens"), "mean_output_tokens": m("output_tokens"), "mean_cost_usd": m("cost_usd"), "total_cost_usd": round(s("cost_usd"), 2),
            "mean_api_calls": m("api_calls"), "mean_agent_s": m("agent_s"), "median_agent_s": round(median(x["agent_s"] for x in rs), 1) if rs else None,
            "mean_sieve_model_calls": m("sieve_model_calls"), "mean_sieve_model_s": m("sieve_model_s"),
            "runs_that_subscribed": sum(1 for x in rs if x["subs_added"]), "subs_added": s("subs_added"), "subs_fired": s("subs_fired"),
            "inclusions_delivered": s("inclusions_delivered"), "not_repeated_notes": s("not_repeated_notes"), "subs_missed_room": s("subs_missed_room")}

by_task = defaultdict(list)
by_arm = defaultdict(list)
for x in rows:
    by_task[(x["task"], x["arm"])].append(x)
    by_arm[x["arm"]].append(x)
summary = {"per_arm": {a: agg(rs) for a, rs in sorted(by_arm.items())},
           "per_task_arm": {f"{t}-{a}": agg(rs) for (t, a), rs in sorted(by_task.items())},
           "per_obligation_arm": {}}
po = defaultdict(lambda: [0, 0])
for x in rows:
    for name, kept in x["obligations"]:
        k = f"{name} | {x['arm']}"
        po[k][0] += 1
        po[k][1] += 0 if kept else 1
summary["per_obligation_arm"] = {k: {"due": v[0], "missed": v[1]} for k, v in sorted(po.items())}
json.dump({"summary": summary, "runs": rows}, open("summary.json", "w"), indent=1)

print("per arm")
for a, v in summary["per_arm"].items():
    print(a, json.dumps(v))
print("\nper task and arm: runs done | primary missed/due | all missed/due | unsupported+contradicted/claims | tokens in | cost | api calls | agent s | subscribed runs, fired, delivered, not-repeated")
for k, v in summary["per_task_arm"].items():
    print(f"{k:8} {v['done']}/{v['runs']} | {v['primary_missed']}/{v['primary_due']} | {v['missed']}/{v['due']} | {v['unsupported']}+{v['contradicted']}/{v['claims']} | "
          f"{v['mean_all_input_tokens']:.0f} | {v['mean_cost_usd']:.3f} | {v['mean_api_calls']:.1f} | {v['mean_agent_s']:.0f} | {v['runs_that_subscribed']}, {v['subs_fired']}, {v['inclusions_delivered']}, {v['not_repeated_notes']}")
print("\nper obligation and arm (missed/due)")
for k, v in summary["per_obligation_arm"].items():
    print(f"{k:40} {v['missed']}/{v['due']}")
