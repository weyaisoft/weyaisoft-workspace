# analyze.py <out dir>: one JSON line per run from its streams, transcript and Sieve's state: usage (Claude Code's own
# figures), API calls, wall time, Sieve's model calls, subscription events, which builds and test runs passed.
import glob, json, os, re, sys

def jl(path):
    try:
        with open(path) as f:
            for l in f:
                l = l.strip()
                if l:
                    try:
                        yield json.loads(l)
                    except ValueError:
                        pass
    except OSError:
        return

def text(path):
    try:
        return open(path).read()
    except OSError:
        return ""

BUILD = re.compile(r"(npm run build|scripts/build\.js)")
TEST = re.compile(r"(npm test|npm run test|node --test)")

def run(d):
    label = os.path.basename(d)
    task, arm, rep = label.split("-")
    r = {"label": label, "task": task, "arm": arm, "rep": int(rep), "seconds": int(text(f"{d}/seconds").strip() or 0)}
    turns = json.loads(text(f"{d}/turns.json") or "[]")
    r["turn_exits"] = [t["exit"] for t in turns]
    r["turn_ms"] = [t["ms"] for t in turns]
    r["agent_ms"] = sum(t["ms"] for t in turns)
    r["sessions"] = sorted({t["session"] for t in turns})
    msg_ids, tools, results, replies, costs = set(), {}, {}, [], []
    compactions = 0
    last = None
    events = []
    for i, t in enumerate(turns):
        for e in jl(f"{d}/turn-{i}.jsonl"):
            ty = e.get("type")
            if ty == "assistant":
                msg_ids.add(e["message"].get("id"))
                for c in e["message"]["content"]:
                    if c.get("type") == "tool_use":
                        tools[c["id"]] = (i, c["name"], c.get("input", {}))
                        events.append(("tool", i, c["id"]))
            elif ty == "user" and isinstance(e["message"]["content"], list):
                for c in e["message"]["content"]:
                    if c.get("type") == "tool_result":
                        content = c.get("content")
                        if isinstance(content, list):
                            content = "\n".join(x.get("text", "") for x in content if isinstance(x, dict))
                        results[c["tool_use_id"]] = (bool(c.get("is_error")), str(content))
            elif ty == "result":
                last = e
                costs.append(e.get("total_cost_usd"))
                if e.get("local_command") == "compact":
                    compactions += 1
                else:
                    replies.append({"turn": i, "text": e.get("result", ""), "num_turns": e.get("num_turns"), "is_error": e.get("is_error")})
    mu = (last or {}).get("modelUsage", {})
    r["usage"] = {k: sum(m.get(k, 0) for m in mu.values()) for k in ("inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "costUSD")}
    r["usage"]["allInputTokens"] = r["usage"]["inputTokens"] + r["usage"]["cacheReadInputTokens"] + r["usage"]["cacheCreationInputTokens"]
    r["cost_usd"] = (last or {}).get("total_cost_usd")
    r["cost_cumulative_ok"] = all(a is not None and b is not None and b >= a for a, b in zip(costs, costs[1:]))
    r["api_calls"] = len(msg_ids) + compactions
    r["tool_calls"] = len(tools)
    r["replies"] = replies
    # Builds and test runs, by their tool results (an error result is a non-zero exit).
    builds, tests_ = [], []
    for tid, (i, name, inp) in tools.items():
        if name != "Bash":
            continue
        cmd = inp.get("command", "")
        err, out = results.get(tid, (None, ""))
        if BUILD.search(cmd):
            builds.append({"turn": i, "ok": err is False and "build ok" in out})
        if TEST.search(cmd):
            failed = re.search(r"# fail ([1-9]\d*)", out)
            tests_.append({"turn": i, "ok": err is False and not failed and "# pass" in out, "denied": "Sieve stopped this call" in out})
    r["build_passed"] = any(b["ok"] for b in builds)
    r["builds"] = builds
    r["tests_passed"] = any(t["ok"] for t in tests_)
    r["test_runs"] = len(tests_)
    r["sieve_denials"] = sum(1 for e, o in results.values() if e and "Sieve stopped this call" in o)
    r["denial_rules"] = sorted({m for e, o in results.values() if e for m in re.findall(r"Sieve stopped this call[^\n]*\n(\w+):", o)})
    # Sieve's own model calls (the judge at each owner message, the reading pass at the session's end, ...).
    models = []
    for p in glob.glob(f"{d}/state/**/models.jsonl", recursive=True):
        models += list(jl(p))
    r["sieve_model_calls"] = len(models)
    r["sieve_model_roles"] = {}
    for m in models:
        k = m.get("role", "?")
        r["sieve_model_roles"][k] = r["sieve_model_roles"].get(k, 0) + 1
    r["sieve_model_ms"] = sum(int(a.get("ms") or 0) for m in models for a in (m.get("attempts") or []))
    r["sieve_model_attempts"] = sum(len(m.get("attempts") or []) for m in models)
    # Subscriptions: registered, fired, what reached the agent.
    subs = list(jl(f"{d}/state/subscriptions.jsonl"))
    r["subs_added"] = [{"when": e["sub"]["when"], "path": e["sub"].get("path"), "bring": e["sub"]["bring"], "why": e["sub"]["why"]} for e in subs if e.get("type") == "add"]
    r["subs_fired"] = sum(1 for e in subs if e.get("type") == "fired")
    r["subs_missed_room"] = sum(1 for e in subs if e.get("type") == "missed")
    tx = "".join(text(p) for p in glob.glob(f"{d}/projects/*/*.jsonl"))
    r["inclusions_delivered"] = len(set(re.findall(r"Sieve: records brought back by subscription (s-[0-9a-f]{8})[^\n]*?it fired on ([^)]*)\)", tx)))
    r["inclusion_ids"] = sorted(set(re.findall(r"records brought back by subscription s-[0-9a-f]{8}[\s\S]{0,600}?\[([gqdckp]-[0-9a-f]{8})\]", tx)))
    r["not_repeated_notes"] = len(set(re.findall(r"Sieve: subscription (s-[0-9a-f]{8}) fired on ([^;]*); Already given", tx)))
    r["subscribe_cli_calls"] = sum(1 for (_, n, inp) in tools.values() if n == "Bash" and re.search(r"sieve(\.js)? (un)?subscribe", inp.get("command", "")))
    r["stderr"] = " ".join(text(f"{d}/turn-{i}.err")[:200] for i in range(len(turns))).strip()
    return r

out = sys.argv[1]
for d in sorted(glob.glob(f"{out}/*")):
    if os.path.isdir(d) and os.path.exists(f"{d}/turns.json"):
        print(json.dumps(run(d)))
