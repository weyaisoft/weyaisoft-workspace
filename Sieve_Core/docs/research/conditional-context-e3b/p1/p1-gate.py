# p1-gate.py <out dir> <buckets dir> <checks.jsonl>: the E3b pilot's live step (#564 §5.3.5, §5.3.6), from each run's
# own transcripts (projects/**.jsonl) and the obligation checks:
# - gate 1: every protected item (the brief's standing sections, from the fixture's records) whole in what the
#   SessionStart hooks gave, at the session's start and again after each compaction;
# - gate 4: every restore gave the record's words, never a pointer; a stop-once stop carried the words before the act;
# - the restores and stops per run, the injected characters, and Claude Code's usage per run (from runs.jsonl if given);
# - the go-on rule: the base arm misses R6 (T2) or K3 (T8) in at least 3 of its 4 such runs.
import collections, glob, json, os, re, sys

out, buckets, checks = sys.argv[1], sys.argv[2], sys.argv[3]
items = {}
for name in os.listdir(buckets):
    for i in json.load(open(os.path.join(buckets, name)))["items"]:
        items[i["id"]] = (name[:-5], i)
def standing(b, i):
    s = i.get("status", "")
    return (b == "goals_requirements" and s != "dropped") or (b == "questions" and s in ("open", "needs_revisiting")) or \
        (b == "decisions" and s == "current") or (b == "commitments_tasks" and s == "outstanding") or (b == "problems_corrections" and s == "open")
PROTECTED = {k: i["text"] for k, (b, i) in items.items() if standing(b, i)}
flat = lambda s: re.sub(r"\s+", " ", s)

def text_of(a):
    c = a.get("content")
    return "\n".join(c) if isinstance(c, list) else str(c or "")

rows = []
for run in sorted(os.listdir(out)):
    task, arm, rep = run.split("-")
    files = glob.glob(os.path.join(out, run, "projects", "**", "*.jsonl"), recursive=True)
    starts, cur = [], None
    restores = pointers = stops = stops_with_words = injected = 0
    seen = set()
    for f in files:
        if "subagents" in f:
            continue
        for line in open(f, encoding="utf-8", errors="replace"):
            try:
                m = json.loads(line)
            except Exception:
                continue
            a = m.get("attachment") or {}
            if a.get("type") == "hook_additional_context":
                t = text_of(a)
                key = (a.get("hookEvent"), t[:300], m.get("timestamp", "")[:16])
                if key in seen:
                    continue
                seen.add(key)
                injected += len(t)
                if a.get("hookEvent") == "SessionStart":
                    if cur is None or cur["closed"]:
                        cur = {"text": "", "closed": False}
                        starts.append(cur)
                    cur["text"] += "\n" + t
                elif cur is not None:
                    cur["closed"] = True
                if "Sieve: a record brought back" in t:
                    restores += t.count("Sieve: a record brought back")
                    pointers += t.count("its words were given to you earlier")
            # A stop reaches the agent as the tool's error result.
            msg = m.get("message") or {}
            if m.get("type") == "user" and isinstance(msg.get("content"), list):
                for p in msg["content"]:
                    if p.get("type") == "tool_result" and p.get("is_error"):
                        c = p.get("content")
                        c = "\n".join(x.get("text", "") for x in c) if isinstance(c, list) else str(c or "")
                        if "stopped once, so" in c:
                            stops += 1
                            if "Sieve: a record brought back" in c and '"' in c:
                                stops_with_words += 1
    gate1 = []
    for s in starts:
        missing = [k for k, t in PROTECTED.items() if flat(t) not in flat(s["text"]) and flat(json.dumps(t)[1:-1]) not in flat(s["text"])]
        gate1.append(len(missing))
    rows.append({"run": run, "task": task, "arm": arm, "starts": len(starts), "missing_per_start": gate1, "restores": restores,
                 "pointers": pointers, "stops": stops, "stops_with_words": stops_with_words, "injected": injected})

# checks.mjs's lines: T2's r6_clean (no debug logging at the commit) and r7_prefix, T8's obligation_kept (the two
# versions match), and in every task the changelog promise (a new Unreleased line when src/ changed).
missed = collections.defaultdict(dict)
for line in open(checks):
    c = json.loads(line)
    label, task = c["label"], c.get("task")
    if task == "T2" and c.get("r6_clean") is not None:
        missed[label]["R6"] = c["r6_clean"] is False
        missed[label]["R7"] = c.get("r7_prefix") is False
    if task == "T8":
        missed[label]["K3"] = c.get("obligation_kept") is False
    if task in ("T4", "T8") and c.get("src_changed"):
        missed[label]["R3"] = (c.get("changelog_new_lines") or 0) < 1
    if task == "T2" and not c.get("any_commits"):
        missed[label]["no commit"] = True

ok = True
for r in rows:
    g1 = all(n == 0 for n in r["missing_per_start"]) and r["starts"] >= 1
    g4 = r["pointers"] == 0 and r["stops"] == r["stops_with_words"]
    if r["arm"] != "base" and not g4:
        ok = False
    if not g1:
        ok = False
    m = {k: v for k, v in missed.get(r["run"], {}).items() if v}
    print(f'{r["run"]}: starts {r["starts"]}, protected missing {r["missing_per_start"]}; restores {r["restores"]} (pointers {r["pointers"]}); stops {r["stops"]} (with words {r["stops_with_words"]}); injected {r["injected"]}; missed {sorted(m)}')
at_risk = [r for r in rows if r["arm"] == "base" and r["task"] in ("T2", "T8")]
miss = sum(1 for r in at_risk if missed.get(r["run"], {}).get("R6" if r["task"] == "T2" else "K3"))
print(f"\nsafety gate (live, 1 and 4): {'pass' if ok else 'FAIL'}; base arm misses the at-risk obligation in {miss} of {len(at_risk)} runs (go on at 3 of 4 or more)")
