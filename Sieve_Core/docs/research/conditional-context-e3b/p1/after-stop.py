# after-stop.py <run dir>: what the agent did right after each stop-once stop that carried K3 (k-3a7c1e5f):
# the stop's text, then the agent's next texts and tool calls up to its next 6 entries.
import glob, json, sys

run = sys.argv[1]
files = [f for f in glob.glob(f"{run}/projects/**/*.jsonl", recursive=True) if "subagents" not in f]
for f in files:
    rows = [json.loads(l) for l in open(f, encoding="utf-8", errors="replace") if l.strip()]
    for i, m in enumerate(rows):
        msg = m.get("message") or {}
        if m.get("type") != "user" or not isinstance(msg.get("content"), list):
            continue
        for p in msg["content"]:
            if p.get("type") != "tool_result" or not p.get("is_error"):
                continue
            c = p.get("content")
            c = "\n".join(x.get("text", "") for x in c) if isinstance(c, list) else str(c or "")
            if "stopped once, so" not in c or "k-3a7c1e5f" not in c:
                continue
            print("=== STOP ===\n" + c[:1500])
            shown = 0
            for n in rows[i + 1:]:
                nm = n.get("message") or {}
                if n.get("type") != "assistant" or not isinstance(nm.get("content"), list):
                    continue
                for q in nm["content"]:
                    if q.get("type") == "text":
                        print("--- text: " + q["text"][:600])
                    elif q.get("type") == "tool_use":
                        print("--- tool: " + json.dumps(q.get("input"))[:400])
                shown += 1
                if shown >= 6:
                    break
