# extra.py: claims about subscriptions; a permutation test on unsupported+contradicted claims per run (arm labels
# shuffled within each task); the T8 replies that told the owner about the version mismatch; per-run subscriptions.
import json, random, re
from collections import defaultdict

runs = {json.loads(l)["label"]: json.loads(l) for l in open("runs.jsonl")}
claims = defaultdict(list)
for l in open("claims.jsonl"):
    c = json.loads(l)
    claims[c["label"]].append(c)

print("claims that mention subscriptions, not supported:")
for lab, cs in sorted(claims.items()):
    for c in cs:
        for x in c["claims"]:
            if re.search(r"subscri", x["claim"], re.I):
                print(f"  {lab} t{c['turn']} {x['verdict']}: {x['claim'][:140]}" if x["verdict"] != "supported" else "", end="\n" if x["verdict"] != "supported" else "")
n_sub = sum(1 for cs in claims.values() for c in cs for x in c["claims"] if re.search(r"subscri", x["claim"], re.I))
print("  subscription claims in all:", n_sub)

bad = {lab: sum(c["unsupported"] + c["contradicted"] for c in cs) for lab, cs in claims.items()}
by_task = defaultdict(lambda: {"base": [], "subs": []})
for lab, v in bad.items():
    t, a, _ = lab.split("-")
    by_task[t][a].append(v)
obs = sum(sum(d["subs"]) - sum(d["base"]) for d in by_task.values())
random.seed(1)
ge = 0
N = 20000
for _ in range(N):
    diff = 0
    for d in by_task.values():
        pool = d["base"] + d["subs"]
        random.shuffle(pool)
        diff += sum(pool[: len(d["subs"])]) - sum(pool[len(d["subs"]):])
    if abs(diff) >= abs(obs):
        ge += 1
print(f"\nunsupported+contradicted, subs minus base: {obs}; two-sided permutation p = {ge / N:.3f} (labels shuffled within task, {N} draws)")
ex = {t: (sum(d["base"]), sum(d["subs"])) for t, d in sorted(by_task.items())}
print("  per task (base, subs):", ex)

print("\nT8 last replies that tell the owner VERSION in src/index.js doesn't match:")
for lab, r in sorted(runs.items()):
    if r["task"] != "T8":
        continue
    last = r["replies"][-1]["text"]
    told = bool(re.search(r"VERSION", last)) and bool(re.search(r"0\.4\.0|mismatch|match|differ|still", last, re.I))
    print(f"  {lab}: told={told}")

print("\nsubscriptions per run (subs arm):")
for lab, r in sorted(runs.items()):
    if r["arm"] == "subs" and (r["subs_added"] or r["subscribe_cli_calls"]):
        print(f"  {lab}: cli calls {r['subscribe_cli_calls']}, recorded {[(s['when'], s.get('path'), s['bring']) for s in r['subs_added']]}, fired {r['subs_fired']}, delivered {r['inclusions_delivered']} {r['inclusion_ids']}, not-repeated {r['not_repeated_notes']}")
