"""A stand-in for an agent host's own command, t3 or herdr, for the provider tests (TST-0010). A provider record's
command names it in data: [python, host_double.py, STATE, t3|herdr]. Every call is recorded (argv after the host word,
and stdin) as one JSON line in STATE.calls; answers come from STATE (JSON) the way the real command answers:

  t3 thread send ID -                    the line from stdin becomes the thread's newest user message; when
                                         t3.hang_send is set it is kept and then the command hangs (cleared first)
  t3 thread show --json --messages N ID  {thread: {threadId, activeRunId}, messages: the newest N}
  herdr agent get T                      {id, result: {type: agent_info, agent: {pane_id, agent_status}}}
  herdr agent prompt T TEXT              refused with agent_blocked when blocked; else TEXT is put on its screen and
                                         the agent is working; when herdr.hang_prompt is "kept" (TEXT put on the
                                         screen first) or "lost" (not), the command then hangs (cleared first)
  herdr agent read T ... --lines N       {id, result: {type: pane_read, read: {text: its screen's last N lines}}}

An unknown thread or pane exits 1 with a JSON error, as the real commands do.
"""
import json
import sys
import time
from pathlib import Path


def main():
    state_path, host, args = Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
    stdin = sys.stdin.read() if args[:2] == ["thread", "send"] else ""
    with open(state_path.with_suffix(".calls"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"host": host, "argv": args, "stdin": stdin}) + "\n")
    state = json.loads(state_path.read_text(encoding="utf-8"))

    def save():
        state_path.write_text(json.dumps(state), encoding="utf-8")

    def fail(code):
        sys.stderr.write(json.dumps({"error": {"code": code}}))
        return 1

    if host == "t3":
        threads, target = state["t3"]["threads"], args[2] if args[:2] == ["thread", "send"] else args[-1]
        if target not in threads:
            return fail("thread_not_found")
        thread = threads[target]
        if args[:2] == ["thread", "send"]:
            thread["messages"].append({"role": "user", "text": stdin})
            hang = state["t3"].pop("hang_send", False)
            save()
            if hang:
                time.sleep(600)  # A hung t3: the adapter must end it at its timeout.
            print(json.dumps({"queued": True}))
            return 0
        if args[:2] == ["thread", "show"]:
            n = int(args[args.index("--messages") + 1])
            print(json.dumps({"thread": {"threadId": target, "activeRunId": "run-1" if thread["active"] else None},
                              "messages": thread["messages"][-n:] if n else []}))
            return 0
    if host == "herdr":
        agents, target = state["herdr"]["agents"], args[2]
        if target not in agents:
            return fail("agent_not_found")
        agent = agents[target]
        if args[:2] == ["agent", "get"]:
            print(json.dumps({"id": "1", "result": {"type": "agent_info", "agent": {
                "pane_id": target, "agent_status": agent["status"]}}}))
            return 0
        if args[:2] == ["agent", "prompt"]:
            if agent["status"] == "blocked":
                return fail("agent_blocked")
            hang = state["herdr"].pop("hang_prompt", None)
            if hang != "lost":
                agent["screen"] += args[3] + "\n"
                agent["status"] = "working"
            save()
            if hang:
                time.sleep(600)  # A hung herdr: the adapter must end it at its timeout.
            print(json.dumps({"id": "1", "result": {"type": "agent_prompted", "agent": {"pane_id": target}}}))
            return 0
        if args[:2] == ["agent", "read"]:
            n = int(args[args.index("--lines") + 1])
            text = "".join(agent["screen"].splitlines(keepends=True)[-n:])
            print(json.dumps({"id": "1", "result": {"type": "pane_read", "read": {"text": text}}}))
            return 0
    return fail("unknown_command")


if __name__ == "__main__":
    sys.exit(main())
