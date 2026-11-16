"""The MCP bridge and the providers (IMP-0013): TST-0008 through the bridge, TST-0010 with test doubles of the host
commands, and the automated precursor of TST-0015.

The real bridge (node bridge/start.mjs, @utcp/mcp-bridge 1.1.0 from bridge/node_modules) is driven over stdio as an
MCP client would, started hidden, on a UTCP config made by scripts/hud_bridge.py for a free loopback port (never 8840
or 8850) where a tool server on a temp database runs. The host commands are tests/doubles/host_double.py, named in the
provider records' command field; the bridge's environment is cleared of every real T3, herdr, Claude and Codex
variable, so nothing here can reach the owner's threads or panes.
"""
import base64
import http.client
import json
import os
import queue
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import psutil

from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import Permissions
from synapse_hud.core import programs
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.store import Store, StoreError
from synapse_hud.service import providers, tokens
from synapse_hud.service.providers import Providers, run_hidden
from synapse_hud.service.server import ToolServer
from synapse_hud.service.tools import Tools

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import hud_bridge  # noqa: E402

START = ROOT / "bridge" / "start.mjs"
DOUBLE = ROOT / "tests" / "doubles" / "host_double.py"
NODE = shutil.which("node")
CLEARED = ("T3CODE", "HERDR", "CLAUDE", "CODEX", "SYNAPSE_HUD", "HUD_", "UTCP_")
WAIT_S = 60  # A guard against a hung bridge, never what a test waits for.


def node(node_id, kind, parent_id, fields, owner=None):
    """A record; an agent's create leaves the owner out (the tool sets it to the caller)."""
    return {"id": node_id, "parent_id": parent_id, "kind": kind, "label": node_id, "description": f"{node_id}.",
            "fields": fields, "settings": {}, "permissions": [], **({"owner": owner} if owner else {})}


class Bridge:
    """One bridge process and a minimal MCP client over its stdio."""

    def __init__(self, test, config, token=None, env=None, cwd=None):
        sent = {k: v for k, v in os.environ.items() if not k.upper().startswith(CLEARED)}
        sent.update({"UTCP_CONFIG_FILE": str(config), "SYNAPSE_HUD_IDENTITY_ENV": ",".join(hud_bridge.identity_names()),
                     **({"SYNAPSE_HUD_TOKEN": token} if token else {}), **(env or {})})
        self.proc = subprocess.Popen([NODE, str(START)], cwd=str(cwd or ROOT), env=sent, stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        test.addCleanup(self.close)
        self.lines, self.next_id = queue.Queue(), 0
        threading.Thread(target=self._read, daemon=True).start()
        reply = self.request("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                            "clientInfo": {"name": "hud-tests", "version": "1"}})
        assert reply["result"]["serverInfo"]["name"], reply
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def _read(self):
        for raw in self.proc.stdout:
            try:
                self.lines.put(json.loads(raw))
            except ValueError:
                pass  # Stdout carries only MCP (start.mjs sends the bridge's own lines to stderr).

    def _send(self, message):
        self.proc.stdin.write((json.dumps(message) + "\n").encode("utf-8"))
        self.proc.stdin.flush()

    def request(self, method, params):
        self.next_id += 1
        self._send({"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params})
        while True:
            message = self.lines.get(timeout=WAIT_S)
            if message.get("id") == self.next_id:
                return message

    def meta(self, name, arguments=None):
        reply = self.request("tools/call", {"name": name, "arguments": arguments or {}})
        return json.loads(reply["result"]["content"][-1]["text"])

    def call(self, tool, args):
        """The HUD tool's reply, or {error} when the bridge reports a failure."""
        out = self.meta("call_tool", {"tool_name": f"hud.{tool}", "arguments": {"args": args}})
        return out["result"] if out.get("success") else {"error": out.get("error", "")}

    def close(self):
        if self.proc.poll() is None:
            self.proc.stdin.close()
            self.proc.kill()
        self.proc.wait(10)
        self.proc.stdout.close()


@unittest.skipIf(NODE is None, "node is not on PATH")
class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue((ROOT / "bridge" / "node_modules" / "@utcp" / "mcp-bridge").is_dir(),
                        "run: npm ci --prefix bridge")
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-bridge-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = Permissions(self.store)
        self.services = Services(self.store)
        self.addCleanup(self.services.close)
        hud = Behaviours(self.store, self.perms, framework_registry(System(), self.services))
        self.answers = Answers(self.perms)
        self.providers = Providers(self.store, self.perms, environ={})
        self.answers.listeners.append(self.providers.answered)
        self.server = ToolServer(self.store, Tools(self.store, self.perms, hud, self.answers), port=0,
                                 providers=self.providers).start()
        self.addCleanup(self.server.close)
        self.assertNotIn(self.server.port, (8840, 8850))
        self.config = self.tmp / "hud.utcp.json"
        self.config.write_text(json.dumps(hud_bridge.utcp_config(self.server.port)), encoding="utf-8")
        self.alpha = tokens.issue(self.store, "alpha", "agent")
        self.beta = tokens.issue(self.store, "beta", "agent")
        # the owner binds where each agent's answers may go when he issues its token.
        self.in_t3 = tokens.issue(self.store, "in_t3", "agent",
                                  answer_to={"provider": "provider.t3", "target": "thread-test-1"})
        self.in_herdr = tokens.issue(self.store, "in_herdr", "agent",
                                     answer_to={"provider": "provider.herdr", "target": "w1:p1"})
        self.outcomes = []
        self.providers.emit = self.outcomes.append
        self.store.create(node("dock.control", "dock", None, {"title": "Control"}, "owner"))
        self.store.create(node("dock.tools", "dock", None, {"title": "Tools"}, "owner"))
        self.store.create(node("button.ping", "button", "dock.control",
                               {"label": "Ping", "behaviour": "button.ping.run", "does": "Pings."}, "owner"))
        self.store.create(node("button.ping.run", "behaviour", "button.ping",
                               {"capability": "event.send", "inputs": {"event": "pinged"}}, "owner"))
        self.state = self.tmp / "hosts.json"
        self.state.write_text(json.dumps({"t3": {"threads": {"thread-test-1": {"active": False, "messages": []}}},
                                          "herdr": {"agents": {"w1:p1": {"status": "working", "screen": ""}}}}),
                              encoding="utf-8")
        for host in ("t3", "herdr"):  # The test doubles, named in data.
            record = self.store.get(f"provider.{host}")
            fields = {**record["fields"], "command": {"env": None, "argv": [sys.executable, str(DOUBLE),
                                                                             str(self.state), host]},
                      "timeout_s": 3, "recheck_s": 0.01}
            self.store.update(record["id"], {"fields": fields}, record["revision"])

    # Helpers.

    def bridge(self, token=None, env=None, cwd=None):
        return Bridge(self, self.config, token=token, env=env, cwd=cwd)

    def calls(self, host):
        path = self.state.with_suffix(".calls")
        lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
        return [c for c in map(json.loads, lines) if c["host"] == host]

    def owner(self, ask_id, approve=True):
        """the owner answers on the trusted surface (what synapse_hud/host does on his real click)."""
        ask = self.perms.pending()[ask_id]
        if approve:
            self.answers.give(ask, ask_id, self.perms.approve(ask_id, by="owner"))
        else:
            self.perms.refuse(ask_id, by="owner")
            self.answers.refused(ask, ask_id)

    def approved(self, bridge, tool, args):
        """Call a tool through the bridge; on an ask, the owner approves, the agent collects the grant through the
        answer tool and calls again with it."""
        reply = bridge.call(tool, args)
        if reply.get("answer") != "ask":
            return reply
        self.owner(reply["ask_id"])
        got = bridge.call("answer", {"ask_id": reply["ask_id"]})
        self.assertEqual(got["answer"], "approved", got)
        return bridge.call(tool, {**args, "grant": got["grant"]})

    def ask(self, bridge):
        """An ask from this agent: creating a button needs the owner's Approve."""
        reply = bridge.call("create", {"record": node("button.asked", "button", "dock.control",
                                                      {"label": "Asked", "does": "Asks."})})
        self.assertEqual(reply["answer"], "ask", reply)
        return reply["ask_id"]

    # TST-0008 through the bridge.

    def test_manual_through_the_bridge_lists_exactly_the_tool_records_and_answers_per_agent(self):
        alpha, beta = self.bridge(self.alpha), self.bridge(self.beta)
        names = {r["fields"]["name"] for r in self.store.nodes("tool")}
        self.assertEqual(set(alpha.meta("list_tools")["tools"]), {f"hud.{n}" for n in names})
        self.assertEqual(alpha.call("describe", {"node": "dock.control"})["for_you"]["caller"], "agent:alpha")
        self.assertEqual(beta.call("describe", {"node": "dock.control"})["for_you"]["caller"], "agent:beta")

    def test_no_token_a_forged_token_or_a_web_page_is_refused(self):
        for bridge in (self.bridge(), self.bridge("forged-" + self.alpha)):
            self.assertEqual(bridge.meta("list_tools")["tools"], [])
            self.assertIn("error", bridge.call("describe", {"node": "dock.control"}))
        for headers, status in (({"Origin": "http://evil.example"}, 403), ({"X-Synapse-Identity": "%%"}, 400)):
            conn = http.client.HTTPConnection("127.0.0.1", self.server.port, timeout=WAIT_S)
            self.addCleanup(conn.close)
            conn.request("GET", "/utcp", headers={"Authorization": f"Bearer {self.alpha}", **headers})
            reply = conn.getresponse()
            self.assertEqual(reply.status, status, reply.read())

    # TST-0010 Providers, with test doubles.

    def test_t3_answer_reaches_the_asking_thread_once(self):
        repo = self.tmp / "repo-t3"
        repo.mkdir()
        bridge = self.bridge(self.in_t3, {"T3CODE_THREAD_ID": "thread-test-1", "CLAUDECODE": "1"}, cwd=repo)
        ask_id = self.ask(bridge)
        identity = self.providers.asks[ask_id]["identity"]  # T3 comes before Claude Code by order.
        self.assertEqual((identity["provider"], identity["target"], Path(identity["repo"])),
                         ("provider.t3", "thread-test-1", repo))
        self.assertEqual(self.providers.status("agent:in_t3", identity), "waiting")

        self.owner(ask_id)
        self.assertEqual(self.providers.step(), {ask_id: "sent"})
        self.assertEqual(self.providers.step(), {})
        sends = [c for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]]
        self.assertEqual([c["argv"] for c in sends], [["thread", "send", "thread-test-1", "-"]])
        self.assertIn(f"approved ask {ask_id} from agent in_t3.", sends[0]["stdin"])
        got = bridge.call("answer", {"ask_id": ask_id})  # The grant comes only through the tool, once.
        self.assertNotIn(got["grant"], sends[0]["stdin"])
        self.assertEqual(self.providers.status("agent:in_t3", identity), "done")

        # A send that hangs is ended at the timeout and not sent again once the line is found in the thread.
        state = json.loads(self.state.read_text(encoding="utf-8"))
        state["t3"]["hang_send"] = True
        self.state.write_text(json.dumps(state), encoding="utf-8")
        second = bridge.call("delete", {"node": "button.ping"})["ask_id"]
        self.owner(second, approve=False)
        self.assertEqual(self.providers.step(), {second: "unsure"})
        self.providers.queue[second]["due"] = 0
        self.assertEqual(self.providers.step(), {second: "sent"})
        sends = [c for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]]
        self.assertEqual(len(sends), 2)
        self.assertIn(f"refused ask {second} from agent in_t3.", sends[1]["stdin"])

    def test_herdr_answer_waits_for_the_turn_to_end_and_reaches_its_pane_once(self):
        bridge = self.bridge(self.in_herdr, {"HERDR_ENV": "1", "HERDR_PANE_ID": "w1:p1", "HERDR_WORKSPACE_ID": "w1",
                                             "CLAUDECODE": "1"})
        ask_id = self.ask(bridge)
        identity = self.providers.asks[ask_id]["identity"]
        self.assertEqual((identity["provider"], identity["target"]), ("provider.herdr", "w1:p1"))
        self.owner(ask_id, approve=False)
        self.assertEqual(self.providers.step(), {ask_id: "held"})  # Working: its turn has not ended.
        self.assertFalse([c for c in self.calls("herdr") if c["argv"][:2] == ["agent", "prompt"]])
        self.assertEqual(self.providers.status("agent:in_herdr", identity), "working")

        state = json.loads(self.state.read_text(encoding="utf-8"))
        state["herdr"]["agents"]["w1:p1"]["status"] = "idle"
        self.state.write_text(json.dumps(state), encoding="utf-8")
        self.providers.queue[ask_id]["due"] = 0
        self.assertEqual(self.providers.step(), {ask_id: "sent"})
        self.assertEqual(self.providers.step(), {})
        prompts = [c["argv"] for c in self.calls("herdr") if c["argv"][:2] == ["agent", "prompt"]]
        self.assertEqual(len(prompts), 1)
        self.assertEqual(prompts[0][:3], ["agent", "prompt", "w1:p1"])
        self.assertIn(f"refused ask {ask_id} from agent in_herdr.", prompts[0][3])
        self.assertEqual(bridge.call("answer", {"ask_id": ask_id})["answer"], "refused")

    def test_an_answer_goes_to_the_thread_the_asking_agent_claimed_and_names_it(self):
        """alpha's token binds nothing: its answer goes to the thread it claimed, as the old overlay trusted reply_to,
        and the line names alpha, so a misdirected answer shows whose it is."""
        bridge = self.bridge(self.alpha, {"T3CODE_THREAD_ID": "thread-test-1"})
        ask_id = self.ask(bridge)
        self.owner(ask_id)
        self.assertEqual(self.providers.step(), {ask_id: "sent"})
        sends = [c for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]]
        self.assertEqual([c["argv"] for c in sends], [["thread", "send", "thread-test-1", "-"]])
        self.assertIn(f"approved ask {ask_id} from agent alpha.", sends[0]["stdin"])
        got = bridge.call("answer", {"ask_id": ask_id})
        self.assertNotIn(got["grant"], sends[0]["stdin"])

    def test_a_later_header_cannot_redirect_an_answer(self):
        """The claim is bound with the ask: alpha asks from thread-test-1, then claims thread-test-2 on its next
        calls and on the same ask; the answer still goes to thread-test-1, once."""
        state = json.loads(self.state.read_text(encoding="utf-8"))
        state["t3"]["threads"]["thread-test-2"] = {"active": False, "messages": []}
        self.state.write_text(json.dumps(state), encoding="utf-8")
        ask_id = self.ask(self.bridge(self.alpha, {"T3CODE_THREAD_ID": "thread-test-1"}))
        later = self.bridge(self.alpha, {"T3CODE_THREAD_ID": "thread-test-2"})
        self.assertEqual(later.call("answer", {"ask_id": ask_id})["answer"], "waiting")
        other = {**self.providers.asks[ask_id]["identity"], "target": "thread-test-2"}
        made_with = self.providers.asks[ask_id]["token"]
        self.providers.asked(ask_id, "agent:alpha", other, made_with)  # The same ask named again with another claim.
        self.owner(ask_id)
        self.assertEqual(self.providers.step(), {ask_id: "sent"})
        sends = [c["argv"] for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]]
        self.assertEqual(sends, [["thread", "send", "thread-test-1", "-"]])

    def test_no_answer_is_sent_for_an_ask_made_under_a_token_issued_again_since(self):
        """Issuing alpha's token again ends the old one: answers to asks made under it are not sent, whether the owner
        answers before (queued) or after the new token is issued."""
        bridge = self.bridge(self.alpha, {"T3CODE_THREAD_ID": "thread-test-1"})
        queued, later = self.ask(bridge), bridge.call("delete", {"node": "button.ping"})["ask_id"]
        self.owner(queued)
        tokens.issue(self.store, "alpha", "agent")
        self.owner(later)
        self.assertEqual(self.providers.step(), {queued: "dropped"})
        self.assertEqual(self.providers.step(), {})
        self.assertFalse([c for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]])

    def test_an_ask_is_bound_to_the_token_its_call_was_made_with(self):
        """Review A loop 3: the ask recorded whatever token was live when asked() ran, so a token issued again while
        the call was being answered bound the old token's ask to the new one and its answer was sent."""
        old = self.alpha
        header = base64.urlsafe_b64encode(json.dumps({"env": {"T3CODE_THREAD_ID": "thread-test-1"}}).encode()).decode()
        real = self.server.tools.call

        def call_then_reissue(caller, name, args, **made_with):  # the owner issues alpha's token again meanwhile.
            reply = real(caller, name, args, **made_with)
            tokens.issue(self.store, "alpha", "agent")
            return reply

        body = json.dumps({"record": node("button.asked", "button", "dock.control",
                                          {"label": "Asked", "does": "Asks."})}).encode()
        headers = {"Host": f"127.0.0.1:{self.server.port}", "Authorization": f"Bearer {old}",
                   "X-Synapse-Identity": header.rstrip("="), "Content-Length": str(len(body))}
        with mock.patch.object(self.server.tools, "call", call_then_reissue):
            status, reply, _ = self.server.handle("POST", "/tools/create", headers, lambda n: body)
        self.assertEqual((status, reply["answer"]), (202, "ask"), reply)
        self.owner(reply["ask_id"])
        self.assertEqual(self.providers.step(), {})
        self.assertFalse([c for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]])

    def test_answer_to_overrides_the_claimed_thread_or_pane(self):
        """in_herdr (answer_to its pane) claims in_t3's thread, and in_t3 (answer_to its thread) claims in_herdr's
        pane: each answer goes where the owner bound it."""
        state = json.loads(self.state.read_text(encoding="utf-8"))
        state["herdr"]["agents"]["w1:p1"]["status"] = "idle"
        self.state.write_text(json.dumps(state), encoding="utf-8")
        herdr_ask = self.ask(self.bridge(self.in_herdr, {"T3CODE_THREAD_ID": "thread-test-1"}))
        self.owner(herdr_ask)
        self.assertEqual(self.providers.step(), {herdr_ask: "sent"})
        t3_ask = self.ask(self.bridge(self.in_t3, {"HERDR_ENV": "1", "HERDR_PANE_ID": "w1:p1",
                                                   "HERDR_WORKSPACE_ID": "w1"}))
        self.owner(t3_ask)
        self.assertEqual(self.providers.step(), {t3_ask: "sent"})
        prompts = [c["argv"] for c in self.calls("herdr") if c["argv"][:2] == ["agent", "prompt"]]
        sends = [c for c in self.calls("t3") if c["argv"][:2] == ["thread", "send"]]
        self.assertEqual([p[:3] for p in prompts], [["agent", "prompt", "w1:p1"]])
        self.assertIn(f"ask {herdr_ask} from agent in_herdr.", prompts[0][3])
        self.assertEqual([c["argv"] for c in sends], [["thread", "send", "thread-test-1", "-"]])
        self.assertIn(f"ask {t3_ask} from agent in_t3.", sends[0]["stdin"])

    def test_a_timed_out_host_command_ends_only_the_processes_it_started(self):
        # Review L9: the timeout ended its tree with taskkill /T, which follows parent pids alone; programs.py's walk now.
        child = ("import subprocess,sys,time;subprocess.Popen([sys.executable,'-c','import time;time.sleep(60)'],"
                 "creationflags=0x08000000);time.sleep(60)")
        seen = []

        def walk(pid, force, wait_s):
            seen.extend(programs.own_tree([pid]))
            return programs.end_tree(pid, force, wait_s)
        with mock.patch.object(providers, "end_tree", side_effect=walk):
            self.assertEqual(run_hidden([sys.executable, "-c", child], "", 3)[0], providers.TIMED_OUT)
        self.addCleanup(lambda: [p.kill() for p in seen if p.is_running()])
        self.assertGreaterEqual(len(seen), 2)  # The command and the process it started.
        _, alive = psutil.wait_procs(seen, timeout=5)
        self.assertEqual(alive, [])

    def test_host_commands_never_get_the_token(self):
        probe = [sys.executable, "-c", "import os, sys; sys.stdout.write(repr(sorted(k for k in os.environ "
                                       "if 'SYNAPSE_HUD' in k.upper())))"]
        fake = secrets.token_urlsafe(16)
        with mock.patch.dict(os.environ, {"SYNAPSE_HUD_TOKEN": fake, "hud_SYNAPSE_HUD_TOKEN": fake}):
            code, out, _ = run_hidden(probe, "", WAIT_S)
        self.assertEqual((code, out), (0, "[]"))

    def test_a_batch_file_host_is_never_started_with_arguments_cmd_would_read(self):
        """t3 is a .cmd: cmd.exe reads its own syntax in a batch file's arguments however Python quotes them."""
        bat = self.tmp / "host.cmd"
        bat.write_bytes(b"@echo off\r\necho ARGS %*\r\n")
        for text in ('x" & echo INJECTED & "', "%PATH%"):
            code, out, _ = run_hidden([str(bat), "agent", "prompt", "w1:p1", text], "", WAIT_S)
            self.assertEqual((code, out), (None, ""))
        self.assertEqual(run_hidden([str(bat), "thread", "send", "thread-test-1", "-"], "", WAIT_S)[:2],
                         (0, "ARGS thread send thread-test-1 -\r\n"))

    def test_a_timed_out_herdr_prompt_is_sent_again_only_when_the_pane_shows_it_never_arrived(self):
        identity = {"provider": "provider.herdr", "target": "w1:p1", "repo": None, "env": {}, "header": ""}

        def herdr(**agent):
            state = json.loads(self.state.read_text(encoding="utf-8"))
            hang = agent.pop("hang_prompt", None)
            state["herdr"]["agents"]["w1:p1"].update(agent)
            state["herdr"].update({"hang_prompt": hang} if hang else {})
            self.state.write_text(json.dumps(state), encoding="utf-8")

        def answer():
            ask_id = self.server.tools.call("agent:in_herdr", "create", {"record": node(
                "button.asked", "button", "dock.control", {"label": "Asked", "does": "Asks."})})["ask_id"]
            self.providers.asked(ask_id, "agent:in_herdr", identity, tokens.digest(self.in_herdr))
            self.providers.answered("agent:in_herdr", ask_id, "approved")
            self.assertEqual(self.providers.step(), {ask_id: "unsure"})  # The prompt hung and was ended.
            self.providers.queue[ask_id]["due"] = 0
            return ask_id

        def prompts():
            return [c["argv"][3] for c in self.calls("herdr") if c["argv"][:2] == ["agent", "prompt"]]

        # It got there, the agent worked, and its output scrolled the line past what agent read shows.
        herdr(status="idle", hang_prompt="kept")
        first = answer()
        herdr(status="idle", screen=json.loads(self.state.read_text(encoding="utf-8"))["herdr"]["agents"]["w1:p1"]
              ["screen"] + "".join(f"output line {n}\n" for n in range(250)))
        self.assertEqual(self.providers.step(), {first: "dropped"})
        self.assertEqual(len(prompts()), 1)

        # It never got there, and the pane's whole recent history shows so: sent again, once.
        herdr(status="idle", screen="ready\n", hang_prompt="lost")
        second = answer()
        self.assertEqual(self.providers.step(), {second: "sent"})
        self.assertEqual(self.providers.step(), {})
        self.assertEqual(len(prompts()), 3)
        self.assertEqual(prompts()[1], prompts()[2])

    def test_a_bad_answer_to_is_refused_in_plain_words(self):
        for answer_to, words in (
                ({"provider": "provider.t4", "target": "x"},
                 "'provider.t4' is not a provider answers are sent through; use one of provider.herdr, provider.t3"),
                ({"provider": "provider.claude_code", "target": "x"}, "use one of provider.herdr, provider.t3"),
                ({"provider": "provider.t3", "target": "bad/thread"},
                 "'bad/thread' is not a T3 Code thread or pane id")):
            with self.assertRaises(StoreError) as caught:
                tokens.issue(self.store, "gamma", "agent", answer_to=answer_to)
            self.assertIn(words, str(caught.exception))
        self.assertIsNone(self.store.get("principal.gamma"))

    def test_claude_code_and_codex_alone_get_nothing_sent_and_wait_through_the_answer_tool(self):
        for env, provider in (({"CLAUDECODE": "1"}, "provider.claude_code"), ({}, "provider.codex")):
            bridge = self.bridge(self.alpha, env)
            ask_id = self.ask(bridge)
            self.assertEqual(self.providers.asks[ask_id]["identity"]["provider"], provider)
            self.assertEqual(bridge.call("answer", {"ask_id": ask_id})["answer"], "waiting")
            self.owner(ask_id)
            self.assertEqual(self.providers.step(), {})
            self.assertEqual(bridge.call("answer", {"ask_id": ask_id})["answer"], "approved")
        self.assertEqual(self.calls("t3") + self.calls("herdr"), [])

    # The automated precursor of TST-0015.

    def test_an_agent_uses_the_hud_through_the_bridge(self):
        bridge = self.bridge(self.alpha, {"CLAUDECODE": "1"})
        dock = bridge.call("describe", {"node": "dock.control"})
        self.assertEqual(dock["node"]["id"], "dock.control")
        self.assertEqual([h["id"] for h in dock["holds"]], ["button.ping"])
        self.assertEqual(dock["for_you"]["caller"], "agent:alpha")
        for key in ("where", "kind", "for_you"):
            self.assertIn(key, dock)
        self.assertIn("inputs", dock["kind"])
        self.assertIn("outputs", dock["kind"])

        found = bridge.call("find", {"kind": "button", "text": "Ping"})
        self.assertIn("button.ping", json.dumps(found))
        acted = self.approved(bridge, "act", {"node": "button.ping", "action": "press"})
        self.assertNotIn("error", acted, acted)

        created = self.approved(bridge, "create", {"record": node("button.made", "button", "dock.control",
                                                                  {"label": "Made", "does": "Made by an agent."})})
        self.assertEqual(created.get("created"), "button.made", created)
        moved = self.approved(bridge, "move", {"node": "button.made", "parent_id": "dock.tools"})
        self.assertNotIn("error", moved, moved)
        self.assertEqual(self.store.get("button.made")["parent_id"], "dock.tools")
        deleted = self.approved(bridge, "delete", {"node": "button.made"})
        self.assertNotIn("error", deleted, deleted)
        self.assertIsNone(self.store.get("button.made"))

        matrix = bridge.call("matrix", {})
        self.assertEqual({t["name"] for t in matrix["tools"]}, {r["fields"]["name"] for r in self.store.nodes("tool")})

    def test_the_bridge_config_files_match_the_records(self):
        self.assertEqual(hud_bridge.check(out=lambda line: None), 0)


if __name__ == "__main__":
    unittest.main()
