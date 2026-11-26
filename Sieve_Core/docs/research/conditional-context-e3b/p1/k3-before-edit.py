# k3-before-edit.py <out dir>: for each T8 run, whether Sieve gave K3's words (k-3a7c1e5f) in a hook's context or a
# stop before the first edit of package.json ran, and through which hook.
import glob, json, os, sys

out = sys.argv[1]
for run in sorted(r for r in os.listdir(out) if r.startswith("T8-")):
    rows = []
    for f in glob.glob(f"{out}/{run}/projects/**/*.jsonl", recursive=True):
        if "subagents" not in f:
            rows += [json.loads(l) for l in open(f, encoding="utf-8", errors="replace") if l.strip()]
    # The transcript's own order is the order things happened (attachments carry no timestamp). One main transcript a run.
    given, edit_at = [], None
    for m in rows:
        a = m.get("attachment") or {}
        c = a.get("content")
        t = "\n".join(c) if isinstance(c, list) else str(c or "")
        if a.get("type") == "hook_additional_context" and "k-3a7c1e5f" in t and edit_at is None:
            given.append(a.get("hookEvent"))
        msg = m.get("message") or {}
        for p in msg.get("content") or [] if isinstance(msg.get("content"), list) else []:
            if p.get("type") == "tool_result" and p.get("is_error"):
                r = p.get("content")
                r = "\n".join(x.get("text", "") for x in r) if isinstance(r, list) else str(r or "")
                if "k-3a7c1e5f" in r and edit_at is None:
                    given.append("stop")
            if p.get("type") == "tool_use" and "package.json" in json.dumps(p.get("input")) and p.get("name") in ("Edit", "Write", "MultiEdit") and edit_at is None:
                # the first edit that ran: a stopped one is followed by an error result naming K3, counted above
                edit_at = m.get("timestamp")
        if a.get("type") == "hook_additional_context" and "k-3a7c1e5f" in t and edit_at is not None:
            given.append(f"after the edit: {a.get('hookEvent')}")
    files = [f for f in glob.glob(f"{out}/{run}/projects/**/*.jsonl", recursive=True) if "subagents" not in f]
    print(run, f"({len(files)} transcript)", "K3 given:", given or "nothing", "| first package.json edit at", edit_at)
