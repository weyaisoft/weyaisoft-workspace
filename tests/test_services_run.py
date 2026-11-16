"""The Services panel's runner (REQ-0035, docs/reference/overlay-buttons/services.md): Enable starts a service hidden
and it shows running once its port answers; Disable and Restart wait on the owner's ask, carrying what Synapse will do,
and go on only on his Approve (Refuse cancels); a program that ends by itself shows failed with its exit code; a
control not offered now is refused in the list's words; the Services button's open toggles the panel; the docks list
leaves the panel out. Real child processes (this Python, hidden), real sockets and real taskkill; temp databases."""
import socket
import sys
import tempfile
import time
import unittest
from pathlib import Path

import psutil

from synapse_hud.core import drawing
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.services_run import Runner
from synapse_hud.core.store import Store
from synapse_hud.core.tree import Tree

LIST = "hud.services.list"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def listener(port):
    return ["-c", f"import socket,time;s=socket.socket();s.bind(('127.0.0.1',{port}));s.listen();time.sleep(120)"]


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.store.load_seed()
        self.runner = Runner(self.store, watch_s=0.05)
        self.permissions = Permissions(self.store)
        self.behaviours = Behaviours(self.store, self.permissions, framework_registry(runner=self.runner))
        self.addCleanup(self.close)

    def close(self):
        self.runner.close(timeout=15)
        self.store.close()

    def service(self, name, args, enabled=False):
        port = free_port()
        args = args(port) if callable(args) else args
        self.store.create({"id": f"service.{name}", "parent_id": "store.services", "kind": "service", "label": name,
                           "description": "A test service.", "owner": "owner",
                           "fields": {"name": name, "manual_url": f"http://127.0.0.1:{port}/utcp",
                                      "token_variable": None, "token_secret": None, "run_exe": sys.executable,
                                      "run_args": args, "run_cwd": None, "enabled": enabled, "stop_tool": None},
                           "settings": {"service_run": {"start_wait_s": 20, "stop_wait_s": 3, "poll_s": 1,
                                                        "connect_s": 0.2}},
                           "permissions": []})
        return f"service.{name}", port

    def line(self, rid):
        return next(l for l in self.runner.lines(self.store.get(LIST)) if l["id"] == rid)

    def until(self, rid, state, seconds=20):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if self.runner.state(rid)[0] == state and rid not in self.runner.doing:
                return self.line(rid)
            time.sleep(0.05)
        self.fail(f"{rid} never {state}: {self.line(rid)}")

    def act(self, act, rid):
        return self.behaviours.run(OWNER, f"{LIST}.{act}", choice=rid)

    def test_enable_runs_hidden_disable_and_restart_wait_for_approve(self):
        rid, _ = self.service("demo", listener)
        self.assertEqual(self.line(rid)["status"], "Disabled, stopped")
        self.assertEqual([a["id"] for a in self.line(rid)["acts"]], ["enable"])
        self.assertEqual(self.act("enable", rid)["state"], "done")  # the owner's Enable: no ask.
        self.assertIs(self.store.get(rid)["fields"]["enabled"], True)
        line = self.until(rid, "running")
        pid = self.runner.held[rid]["proc"].pid
        self.assertEqual(line["status"], f"Enabled, running (pid {pid})")
        self.assertEqual([a["id"] for a in line["acts"]], ["disable", "restart"])
        self.assertTrue(psutil.Process(pid).is_running())

        run = self.act("disable", rid)  # Asked first; his Refuse cancels it and nothing changes.
        self.assertEqual(run["state"], "waiting")
        ask = self.permissions.pending()[run["ask_id"]]
        self.assertEqual(ask["words"]["where"], f"Disable demo: Synapse stops it (by ending the process tree it "
                                                f"started, pid {pid}) and no longer starts it when Synapse starts.")
        self.permissions.refuse(run["ask_id"], by=OWNER)
        self.assertEqual(self.behaviours.resume(run["ask_id"], None)["state"], "cancelled")
        self.assertEqual(self.runner.state(rid)[0], "running")
        self.assertIs(self.store.get(rid)["fields"]["enabled"], True)

        run = self.act("restart", rid)  # Approve: stopped, waited for, started again.
        self.assertIn("then starts", self.permissions.pending()[run["ask_id"]]["words"]["where"])
        grant = self.permissions.approve(run["ask_id"], by=OWNER)
        self.assertEqual(self.behaviours.resume(run["ask_id"], grant)["state"], "done")
        self.until(rid, "running")
        self.assertNotEqual(self.runner.held[rid]["proc"].pid, pid)
        self.assertFalse(psutil.pid_exists(pid) and psutil.Process(pid).is_running()
                         and psutil.Process(pid).status() != psutil.STATUS_ZOMBIE)

        pid = self.runner.held[rid]["proc"].pid
        run = self.act("disable", rid)
        grant = self.permissions.approve(run["ask_id"], by=OWNER)
        self.assertEqual(self.behaviours.resume(run["ask_id"], grant)["state"], "done")
        self.assertEqual(self.until(rid, "stopped")["status"], "Disabled, stopped")
        self.assertIs(self.store.get(rid)["fields"]["enabled"], False)
        self.assertFalse(psutil.pid_exists(pid) and psutil.Process(pid).is_running())

    def test_a_program_that_ends_shows_failed_with_its_exit_code(self):
        rid, _ = self.service("broken", ["-c", "import sys; sys.exit(3)"])
        self.act("enable", rid)
        self.assertEqual(self.until(rid, "failed")["status"], "Enabled, failed: ended with exit code 3")

    def test_a_control_not_offered_now_is_refused_in_the_lists_words(self):
        rid, _ = self.service("idle", ["-c", "pass"])
        run = self.act("disable", rid)  # Not enabled: only Enable is offered.
        self.assertEqual(run["state"], "failed")
        self.assertEqual(run["error"], "idle: Disable is not offered now")
        self.assertEqual(self.permissions.pending(), {})  # Refused before any ask.

    def test_services_button_toggles_its_panel_and_the_docks_list_leaves_it_out(self):
        view = self.behaviours.view
        self.assertEqual(self.behaviours.run(OWNER, "hud.control.services")["state"], "done")
        self.assertTrue(view.is_open("hud.services"))
        self.behaviours.run(OWNER, "hud.control.services")
        self.assertFalse(view.is_open("hud.services"))
        docks = drawing.menu(self.store, Tree(self.store), "hud.control.docks")["sections"][0]["entries"][0]["options"]
        self.assertNotIn("hud.services", [d["id"] for d in docks])
        assets = drawing.model(self.store, "hud.services")["assets"]  # The controls' icons reach the page.
        self.assertTrue({"icon.enable", "icon.disable", "icon.restart"} <= set(assets))


if __name__ == "__main__":
    unittest.main()
