# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Stream this repository's Claude Code transcripts and attribute builder time.

Rerun: python -I transcripts.py  -> raw/transcripts.json
For each session file (main sessions and their sub-agent files) it builds a timeline of
  compaction > foreground tool call > model generation > waiting on a background task > harness gap / idle
and splits each moment equally between the categories active in the top layer. Idle = no turn open and nothing
pending (waiting on owner or away); everything else is builder active time.
(Backslashes in regexes are written as x5c so the file survives shells that fold double backslashes.)
"""
import json, re, pathlib, collections, bisect, datetime as dt
import sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from ukt import ukday

from paths import RAW, transcripts_dir
BS = chr(92)

def ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() if s else None

BASE_TOOLS = ("Bash", "Agent", "Task", "Edit", "Write", "Read", "Grep", "Glob", "Monitor", "TaskStop", "Skill",
              "SendMessage", "WebSearch", "WebFetch", "MultiEdit", "NotebookEdit", "TodoWrite")

def base_tool(name):
    for b in BASE_TOOLS:
        if name == b or name.endswith("_" + b):
            return b
    if "Claude_Browser" in name:
        return "browser_pane"
    if name.startswith("mcp__"):
        return "mcp"
    return name

# Order is priority: the first match wins.
CATS = [
    ("experiments", r"temp/experiments|model-bench|OpenSSH/ssh|ssh[.]exe|spacetimedb-standalone"),
    ("seat_watch", r"seat_watch|chat[.]py|interchat"),
    ("ci_wait", r"gh (pr checks|run (watch|view|list))|statusCheckRollup|gh pr view[^|;&]*(checks|mergeState)"),
    ("ci_py", r"scripts/ci\.py|\bci\.py --event"),
    ("validator", r"validate_traceability"),
    ("probe_brief", r"probe_brief"),
    ("live_check", r"scripts/cas\.py|cas\.py --|chromium|playwright|-live\.mjs|live\.mjs"),
    ("screen_check", r"screen-check"),
    ("vitest", r"vitest|npm (run )?test\b"),
    ("node_test", r"node (--test|[^ ]*\.test\.mjs)|-browser\.test"),
    ("cargo_test", r"cargo (test|nextest)"),
    ("gen_files", r"emit\.mjs|emit-demo|capc[^|;&]*\b(manual|matrix)\b"),
    ("wasm_build", r"wasm32|build_wasm"),
    ("cargo_build", r"cargo (build|check|clippy|run)"),
    ("tsc", r"\btsc\b"),
    ("py_tests", r"unittest|pytest"),
    ("worktree_setup", r"git worktree add|npm (ci|install)\b"),
    ("records_tools", r"update_trace_hashes|merge_trace_map|map_new_files|records_drift|session_brief|docs_dashboard"),
    ("git_land", r"gh pr (create|merge|edit)|git (push|commit|merge|fetch|rebase|pull)\b"),
    ("housekeeping", r"housekeeping|git worktree (remove|prune)|git branch -[dD]"),
    ("poll_wait", r"^\s*(sleep|until|while)\b|;\s*sleep\b|tail -f"),
]
CATS = [(n, re.compile(p, re.I | re.M)) for n, p in CATS]
SCRIPT_RE = re.compile(r"(?:python[\w.\-/\x5c:]*|node)\s+(?:-\w+\s+)*([\w./\x5c:\-]+\.(?:py|mjs|js))", re.I)
FAIL_RE = re.compile(r"\bFAIL\b|\b[1-9]\d* (failed|failing)\b|failed [1-9]|error\[E|FAILED|Traceback|exit code [1-9]", re.I)
NOTE_RE = re.compile(r"<task-notification>.*?</task-notification>", re.S)
SPLIT_RE = re.compile(r"[/\x5c]")
DEBUG = None   # set to a list to collect long harness gaps
SEEN = set()   # line uuids / request ids already counted: forked sessions copy their parent's history
SKIP = ("api-request-blob", "file-history-delta", "file-history-snapshot")

def classify_bash(cmd, scripts):
    text = cmd
    for m in SCRIPT_RE.finditer(cmd):  # ad hoc scripts: classify by what the script itself runs
        name = SPLIT_RE.split(m.group(1))[-1]
        if name in scripts:
            text += "\n" + scripts[name]
    for n, rx in CATS:
        if rx.search(text):
            return n
    return "explore"

def norm_cmd(cmd):
    c = re.sub(r"cd /?[\w/:\x5c\-]*Capsuleer[\w\-]*\s*&&\s*", "", cmd)
    c = re.sub(r"Capsuleer-[\w\-]+", "Capsuleer-X", c)
    return re.sub(r"\s+", " ", c).strip()[:300]

def parse_notes(text, t, out):
    text = text.replace(BS + "n", "\n")
    for blk in NOTE_RE.findall(text):
        tu = re.search(r"<tool-use-id>(.*?)</tool-use-id>", blk)
        tid = re.search(r"<task-id>(.*?)</task-id>", blk)
        st = re.search(r"<status>(.*?)</status>", blk)
        sm = re.search(r"<summary>(.*?)</summary>", blk, re.S)
        rec = {"t": t, "status": st.group(1) if st else None, "summary": sm.group(1)[:200] if sm else ""}
        for key in (tu.group(1) if tu else None, tid.group(1) if tid else None):
            if key and (key not in out or t < out[key]["t"]):
                out[key] = rec

def analyse(path):
    calls, results, notes, reqs = {}, {}, {}, {}
    compacts, humans, stops, scripts = [], [], [], {}
    api_errors = 0
    first = last = None
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            head = line[:90]
            if any(s in head for s in SKIP):
                continue
            try:
                d = json.loads(line)
            except ValueError:
                continue
            ty = d.get("type")
            uid = d.get("uuid") or (d.get("id") if ty == "api-request" else None)
            if uid:
                if uid in SEEN:
                    continue
                SEEN.add(uid)
            t = ts(d.get("timestamp"))
            if t:
                first = t if first is None else min(first, t)
                last = t if last is None else max(last, t)
            if ty == "api-request":
                reqs.setdefault(d["id"], [t, t])
            elif ty == "assistant":
                r = d.get("requestRef")
                if (d.get("message") or {}).get("stop_reason") in ("end_turn", "stop_sequence") and t:
                    stops.append(t)
                if r in reqs and t:
                    reqs[r][1] = max(reqs[r][1], t)
                for c in (d.get("message") or {}).get("content") or []:
                    if isinstance(c, dict) and c.get("type") == "tool_use":
                        inp = c.get("input") or {}
                        calls[c["id"]] = {"t": t, "name": base_tool(c["name"]), "input": inp}
                        if base_tool(c["name"]) == "Write":
                            fp = str(inp.get("file_path", ""))
                            if re.search(r"\.(py|mjs|js)$", fp):
                                scripts[SPLIT_RE.split(fp)[-1]] = str(inp.get("content", ""))[:20000]
            elif ty == "user":
                c = (d.get("message") or {}).get("content")
                human = (d.get("origin") or {}).get("kind") == "human"
                if d.get("isCompactSummary"):
                    continue
                if isinstance(c, list):
                    has_result = False
                    for x in c:
                        if not isinstance(x, dict):
                            continue
                        if x.get("type") == "tool_result":
                            has_result = True
                            results[x.get("tool_use_id")] = (t, bool(x.get("is_error")), d.get("toolUseResult"),
                                                             json.dumps(x.get("content"))[-3000:])
                        elif x.get("type") == "text" and "<task-notification>" in x.get("text", ""):
                            parse_notes(x["text"], t, notes)
                    if human and not has_result:
                        humans.append(t)
                elif isinstance(c, str):
                    if "<task-notification>" in c:
                        parse_notes(c, t, notes)
                    elif human:
                        humans.append(t)
            elif ty == "queue-operation" and d.get("operation") == "enqueue":
                if "<task-notification>" in str(d.get("content", "")):
                    parse_notes(str(d["content"]), t, notes)
            elif ty == "attachment" and "task-notification" in line:
                parse_notes(json.dumps(d.get("attachment")), t, notes)
            elif ty == "system":
                st = d.get("subtype")
                if st == "compact_boundary":
                    ms = (d.get("compactMetadata") or {}).get("durationMs") or 0
                    compacts.append((t - ms / 1000, t))
                elif st == "api_error":
                    api_errors += 1
                elif st == "stop_hook_summary":
                    stops.append(t)
    return build(path, calls, results, notes, reqs, compacts, api_errors, humans, stops, scripts, first, last)

def build(path, calls, results, notes, reqs, compacts, api_errors, humans, stops, scripts, first, last):
    iv, cmds, agents, note_lag = [], [], [], []   # iv: (start, end, layer, cat); layer 4 compact, 3 fg, 2 model, 1 bg
    for cid, c in calls.items():
        r = results.get(cid)
        if not c["t"] or not r or not r[0]:
            continue
        t0, t1 = c["t"], r[0]
        name, inp = c["name"], c["input"]
        tur = r[2] if isinstance(r[2], dict) else {}
        if name == "Bash":
            cmd = str(inp.get("command", ""))
            cat = classify_bash(cmd, scripts)
            bg = bool(inp.get("run_in_background") or tur.get("backgroundTaskId"))
            n = notes.get(cid) or notes.get(tur.get("backgroundTaskId") or "~")
            end = n["t"] if (bg and n) else t1
            failed = bool(r[1]) or bool(FAIL_RE.search(n["summary"] if (bg and n) else r[3]))
            iv.append((t0, t1, 3, "fg:" + cat))
            if bg and n:
                iv.append((t1, end, 1, "bg:" + cat))
            cmds.append({"t": t0, "cat": cat, "bg": bg, "dur": max(0.0, end - t0), "fg_dur": max(0.0, t1 - t0),
                         "failed": failed, "notified": bool(n), "id": cid, "key": norm_cmd(cmd),
                         "desc": str(inp.get("description", ""))[:120]})
        elif name in ("Agent", "Task"):
            desc = str(inp.get("description", ""))
            st = str(inp.get("subagent_type", ""))
            if re.search(r"review|qa-", st, re.I):
                kind = "review"
            elif re.search(r"savvy|coding|frontend|general", st, re.I):
                kind = "build"
            elif re.search(r"scout|explore|quick", st, re.I):
                kind = "scout"
            else:
                kind = "review" if re.search(r"review|audit", desc, re.I) else "other"
            aid = tur.get("agentId")
            n = notes.get(cid) or (notes.get(aid) if aid else None)
            asyn = tur.get("status") == "async_launched" or bool(tur.get("isAsync"))
            end = n["t"] if (asyn and n) else t1
            iv.append((t0, t1, 3, "fg:agent_" + kind))
            if asyn and n:
                iv.append((t1, end, 1, "bg:agent_" + kind))
            agents.append({"t": t0, "kind": kind, "desc": desc[:120], "type": st, "async": asyn,
                           "dur": max(0.0, end - t0), "finished": bool(n) or not asyn})
        elif name == "Monitor":
            n = notes.get(cid) or notes.get(tur.get("taskId") or "~")
            iv.append((t0, t1, 3, "fg:poll_wait"))
            if n:
                iv.append((t1, n["t"], 1, "bg:poll_wait"))
        else:
            cat = {"Edit": "edit", "Write": "edit", "MultiEdit": "edit", "Read": "read_search", "Grep": "read_search",
                   "Glob": "read_search", "browser_pane": "live_check"}.get(name, "other_tool")
            iv.append((t0, t1, 3, "fg:" + cat))
    for a, b in reqs.values():
        if a and b and b > a:
            iv.append((a, b, 2, "model"))
    for a, b in compacts:
        if a and b and b > a:
            iv.append((a, b, 4, "compaction"))
    starts = sorted(a for a, _ in reqs.values() if a)
    seen = set()
    for n in notes.values():
        if id(n) in seen:
            continue
        seen.add(id(n))
        i = bisect.bisect_left(starts, n["t"])
        if i < len(starts):
            note_lag.append(starts[i] - n["t"])
    opens = sorted(humans + starts)  # a queued notification alone does not open a turn
    stops_s = sorted(stops)

    def turn_open(t):
        i = bisect.bisect_right(opens, t)
        j = bisect.bisect_right(stops_s, t)
        lo = opens[i - 1] if i else None
        ls = stops_s[j - 1] if j else None
        return lo is not None and (ls is None or lo > ls)

    pts = sorted({p for s, e, _, _ in iv for p in (s, e)} | ({first, last} - {None}))
    starts_by = collections.defaultdict(list)
    for x in iv:
        starts_by[x[0]].append(x)
    active = []
    alloc = collections.defaultdict(lambda: collections.defaultdict(float))
    b5 = collections.defaultdict(lambda: collections.defaultdict(float))   # 5-minute buckets for slice windows

    def put(a, b, cname, w):
        if DEBUG is not None and cname == "harness_gap" and b - a > 600:
            DEBUG.append((a, b))
        alloc[ukday(a)][cname] += (b - a) * w
        x = a
        while x < b:
            nxt = min(b, (int(x // 300) + 1) * 300)
            b5[int(x // 300) * 300][cname] += (nxt - x) * w
            x = nxt

    for k in range(len(pts) - 1):
        a, b = pts[k], pts[k + 1]
        active.extend(starts_by.get(a, ()))
        active = [x for x in active if x[1] > a]
        if b <= a:
            continue
        if active:
            top = max(x[2] for x in active)
            cats = [x[3] for x in active if x[2] == top]
            for cname in cats:
                put(a, b, cname, 1 / len(cats))
        else:
            # Mid-turn silence over 10 min with nothing running is a stalled or closed session (seen: a 31.6 h gap
            # after a tool result on 2026-11-03), not harness overhead, so it is kept apart from active time.
            put(a, b, ("harness_gap" if b - a <= 600 else "stalled") if turn_open(a) else "idle", 1)
    return {"file": path.name, "parent": path.parent.parent.name if path.parent.name == "subagents" else None,
            "first": first, "last": last, "api_errors": api_errors, "compactions": len(compacts),
            "compaction_s": sum(b - a for a, b in compacts), "humans": len(humans),
            "alloc": {d: dict(v) for d, v in alloc.items()}, "b5": {str(k): dict(v) for k, v in b5.items()}, "cmds": cmds, "agents": agents,
            "note_lag": note_lag, "tools_with_result": sum(1 for c in calls if c in results), "tools": len(calls)}

def main():
    ROOT = transcripts_dir()
    files = sorted(ROOT.glob("*.jsonl")) + sorted(ROOT.glob("*/subagents/*.jsonl"))
    if not files:
        raise SystemExit(f"no Claude Code transcripts in {ROOT}; the time shares need them")
    out = [analyse(f) for f in files]
    (RAW / "transcripts.json").write_text(json.dumps(out), encoding="utf-8")
    print("sessions", len(out))

if __name__ == "__main__":
    main()
