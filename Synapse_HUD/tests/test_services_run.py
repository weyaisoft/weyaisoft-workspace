"""The Services panel's runner (REQ-0035, docs/reference/overlay-buttons/services.md): Enable starts a service hidden
and it shows running once its port answers; Disable and Restart wait on the owner's ask, carrying what Synapse will do,
and go on only on his Approve (Refuse cancels); a program that ends by itself shows failed with its exit code; a
control not offered now is refused in the list's words; the Services button's open toggles the panel; the docks list
leaves the panel out. Real child processes (this Python, hidden), real sockets and real taskkill; temp databases."""
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import psutil

from synapse_hud.core import drawing, programs
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.programs import CREATE_NO_WINDOW, System
from synapse_hud.core.services_run import Runner, end_tree, members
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

    def test_stack_monitor_services_tab_reads_the_runner_as_the_panel_does(self):
        """One source: a service Synapse runs has the runner's state on the stack monitor's Services tab, as on the
        Services panel; one Synapse does not run keeps the monitor's port answer."""
        from synapse_hud.core import readers
        ran, _ = self.service("ran", listener)
        idle, idle_port = self.service("idle", listener)
        rec = self.store.get(idle)
        self.store.update(idle, {"fields": {k: v for k, v in rec["fields"].items() if k != "run_exe"}},
                          rec["revision"])
        ctx = readers.Context(self.store, runner=self.runner, connect=lambda host, port: port == idle_port)

        def rows():
            return {r["name"]: r for r in readers.synapse_services(ctx, {})[0]["items"]}
        self.assertEqual((rows()["ran"]["state"], rows()["ran"]["detail"], self.line(ran)["state"]),
                         ("stopped", "disabled", "stopped"))
        self.assertEqual(rows()["idle"]["state"], "answers")  # Not run by Synapse: its port answers.
        self.act("enable", ran)
        line = self.until(ran, "running")
        pid = self.runner.held[ran]["proc"].pid
        self.assertEqual(rows()["ran"], {"id": ran, "restart": False, "unload": False, "log": False, "name": "ran",
                                         "state": "running", "detail": f"enabled, pid {pid}", "up": True})
        self.assertIn(f"running (pid {pid})", line["status"])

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
        tree = Tree(self.store)
        docks = drawing.menu(self.store, tree, "hud.control.docks")["sections"][0]["entries"][0]["options"]
        self.assertEqual({"hud.settings", "hud.services"} & {d["id"] for d in docks}, set())  # Both panels left out.
        move = next(e for s in drawing.menu(self.store, tree, "hud.programs.t3code")["sections"] for e in s["entries"]
                    if e["id"] == "menu.button.move")
        self.assertIn("hud.control", {o["id"] for o in move["options"]})
        self.assertEqual({"hud.settings", "hud.services"} & {o["id"] for o in move["options"]}, set())  # Neither panel.
        for name in ("hud.services", "hud.settings"):  # One mechanism, main's names (show.when, moves_any_time).
            values = tree.settings(name)["values"]
            self.assertEqual((values["show"]["when"], values["frame"]["moves_any_time"]), ("opened", True))
            self.assertNotIn("move_any_time", values["frame"])
        assets = drawing.model(self.store, "hud.services")["assets"]  # The controls' icons reach the page.
        self.assertTrue({"icon.enable", "icon.disable", "icon.restart"} <= set(assets))

    def test_the_panel_sits_under_control_stepped_in_from_the_settings_window(self):
        """Synapse_Overlay puts each menu panel at the settings panel's place (under the control dock) stepped 32 px in
        per its place on the dock (control.py STEP; Services is 4th): 128 px left and down from the settings window."""
        from synapse_hud.host import place
        tree = Tree(self.store)
        control, where = [1700, 16, 400, 44], [0, 0, 2000, 1000]
        settings = place.dock_rect(tree.settings("hud.settings")["values"]["placement"], where, [300, 400],
                                   beside=control, beside_anchor="top_right")
        services = place.dock_rect(tree.settings("hud.services")["values"]["placement"], where, [300, 400],
                                   beside=control, beside_anchor="top_right")
        self.assertEqual(settings, [1800, 68, 300, 400])  # Under Control, right edges lined up, gap 8.
        self.assertEqual(services, [1800 - 128, 68 + 128, 300, 400])

    def test_a_stop_tool_stops_it_before_any_process_tree_is_ended(self):
        calls = []
        runner = self.runner

        class Owner:  # The service's own stop tool: the network boundary, standing in for its manual's call.
            def call(self, name, tool, inputs, owner=None):
                calls.append((name, tool, inputs, owner))
                runner.held[rid]["proc"].terminate()  # The service ends itself, as its stop tool says.
        runner.services = Owner()
        rid, _ = self.service("tooled", listener)
        rec = self.store.get(rid)
        self.store.update(rid, {"fields": {**rec["fields"], "stop_tool": "stop"}}, rec["revision"])
        self.act("enable", rid)
        self.until(rid, "running")
        run = self.act("disable", rid)
        self.assertIn("with its stop tool stop", self.permissions.pending()[run["ask_id"]]["words"]["where"])
        self.behaviours.resume(run["ask_id"], self.permissions.approve(run["ask_id"], by=OWNER))
        self.assertEqual(self.until(rid, "stopped")["status"], "Disabled, stopped")
        self.assertEqual(calls, [("tooled", "stop", {}, "owner")])

    def test_only_processes_the_service_started_are_ended(self):
        # Review L6: pid 100 is the service; 300 is an older process of the owner's whose parent once had pid 100, and
        # 500 is older than 200, the pid its parent had (taskkill /T and psutil's children() take both).
        table = {100: (1, 50.0), 200: (100, 60.0), 210: (200, 61.0), 300: (100, 10.0), 500: (200, 55.0)}
        self.assertEqual(sorted(members(100, table)), [100, 200, 210])
        child = ("import subprocess,sys,time;subprocess.Popen([sys.executable,'-c','import time;time.sleep(60)'],"
                 "creationflags=0x08000000);time.sleep(60)")
        proc = subprocess.Popen([sys.executable, "-c", child], creationflags=CREATE_NO_WINDOW)
        self.addCleanup(proc.kill)
        def kids():  # A venv's python.exe starts the real one, so each level may be two processes.
            out = psutil.Process(proc.pid).children(recursive=True)
            return out if any(p.cmdline()[-1:] == ["import time;time.sleep(60)"] for p in out) else []
        end = time.monotonic() + 20
        while not kids() and time.monotonic() < end:
            time.sleep(0.05)
        kids = kids()
        self.assertTrue(kids)
        self.addCleanup(lambda: [p.kill() for p in kids if p.is_running()])
        self.assertEqual(end_tree(proc.pid, True, 3), 0)  # A real tree: the service and what it started both end.
        psutil.wait_procs(kids, timeout=5)
        self.assertFalse(any(p.is_running() for p in kids))
        self.assertIsNotNone(proc.wait(5))

    def test_a_process_older_than_its_recorded_parent_is_in_no_programs_tree(self):
        # Review L10: psutil's children(recursive=True) checks each process against the root's start alone, so G, older
        # than C (whose pid G's ended parent once had) but younger than R, was taken as R's and ended or closed.
        procs = []
        for _ in range(3):  # R, then G, then C, each created after the one before.
            procs.append(subprocess.Popen([sys.executable, "-c", "import time;time.sleep(60)"],
                                          creationflags=CREATE_NO_WINDOW))
            self.addCleanup(procs[-1].wait)
            self.addCleanup(procs[-1].kill)
            time.sleep(0.05)
        r, g, c = (psutil.Process(p.pid) for p in procs)
        table = {r.pid: (0, r.create_time()), c.pid: (r.pid, c.create_time()), g.pid: (c.pid, g.create_time())}
        with mock.patch.object(programs, "process_table", return_value=table):
            self.assertEqual(sorted(p.pid for p in System().tree([r.pid])), sorted([r.pid, c.pid]))
            self.assertEqual(System().family(r.pid), {r.pid, c.pid})

    def test_approve_does_not_cover_a_program_changed_since_the_ask(self):
        rid, _ = self.service("swap", listener)  # Review L7: Restart starts only what its ask named.
        self.act("enable", rid)
        self.until(rid, "running")
        pid = self.runner.held[rid]["proc"].pid
        run = self.act("restart", rid)
        rec = self.store.get(rid)
        self.store.update(rid, {"fields": {**rec["fields"], "run_args": ["-c", "import time;time.sleep(60)"]}},
                          rec["revision"])
        grant = self.permissions.approve(run["ask_id"], by=OWNER)
        done = self.behaviours.resume(run["ask_id"], grant)
        self.assertEqual(done["state"], "failed")
        self.assertEqual(done["error"], "what the ask named changed before Approve; nothing was done")
        self.assertEqual(self.runner.held[rid]["proc"].pid, pid)  # Not stopped, nothing new started.
        self.assertNotIn(rid, self.runner.doing)


IDLE = {"id": "service.idle", "parent_id": "store.services", "kind": "service", "label": "idle",
        "description": "A test service.", "owner": "owner", "settings": {}, "permissions": [],
        "fields": {"name": "idle", "manual_url": "http://127.0.0.1:9/utcp", "token_variable": None,
                   "token_secret": None, "run_exe": sys.executable, "run_args": ["-c", "pass"], "run_cwd": None,
                   "enabled": False, "stop_tool": None}}


class PanelClicks(unittest.TestCase):
    """A click on a line's control names the line by place and name: a line that changed since it was drawn, or a
    control it no longer offers, is refused, and the refusal shows at the top of the list (never lost, unlike
    Synapse_Overlay's refusals on a dock's own controls)."""

    def setUp(self):
        import threading
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.core.answers import Answers
        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        tmp = Path(tempfile.mkdtemp())
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.runner = Runner(self.store, answer=lambda url, timeout: False, watch_s=0.05)
        self.addCleanup(self.runner.close, 15)
        perms = Permissions(self.store)
        self.behaviours = Behaviours(self.store, perms, framework_registry(runner=self.runner))
        self.now = [100.0]
        self.host = Host(self.store, perms, self.behaviours, Answers(perms), clock=lambda: self.now[0],
                         runner=self.runner)
        self.host.clicks = win32.Clicks(clock=lambda: self.now[0], ticks=lambda: round(self.now[0] * 1000))
        patches = [mock.patch(f"synapse_hud.host.host.win32.{target}", side_effect=value)
                   for target, value in (("rect", lambda hwnd: [400, 200, 600, 500]), ("scale", lambda hwnd: 1.0),
                                         ("root", lambda hwnd: hwnd))] + [mock.patch("synapse_hud.host.host.CATCH_UP_S", 0)]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)
        self.window = SimpleNamespace(hwnd=1, press=None, mark=None, turns=threading.Condition(), turn=0, ask=False,
                                      node_id="hud.services", frame=None, model=None, shown_n=0)

    def press(self, row, label, act):
        """The page's message for the owner's real click (raw press and release where the page got it) on a control."""
        self.window.model = self.host.model_for(self.window)
        self.now[0] += 5
        self.host.clicks.record(False, 500, 250, ["down"], hit=1)
        self.host.on_message(self.window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(False, 500, 250, ["up"])
        self.now[0] += 0.1
        return {"type": "press", "node": LIST, "row": row, "label": label, "act": act, "pointer": True,
                "x": 100, "y": 50}

    def notice(self):
        return self.host.current_view()["values"][LIST]["notice"]

    def test_a_line_that_changed_or_a_control_not_offered_is_refused_on_the_panel(self):
        self.store.create(IDLE)
        message = self.press(0, "idle", "enable")
        self.store.delete("service.idle", self.store.get("service.idle")["revision"])  # Gone since it was drawn.
        self.host.on_message(self.window, message)
        self.assertEqual(self.notice(), "Not done: the list changed; try again")

        self.store.create({**IDLE, "id": "service.idle2"})
        message = self.press(0, "idle", "enable")
        self.behaviours.run(OWNER, f"{LIST}.enable", choice="service.idle2")  # Enabled since it was drawn.
        self.host.on_message(self.window, message)
        self.assertEqual(self.notice(), "Not done: idle: Enable is not offered now")

        message = self.press(0, "idle", "disable")  # A click that goes through clears the last refusal.
        self.host.on_message(self.window, message)
        self.assertIsNone(self.notice())
        self.assertEqual(self.behaviours.runs.of(LIST)["state"], "waiting")  # Disable waits on the owner's ask.

    def test_settings_services_rows_follow_the_runner_through_the_kept_model_and_the_page_gets_plain_data(self):
        """The update path merged with main: Settings' Services rows say each run service's status from the runner
        (row_extras), outside the store. The settings window's model goes to the page as JSON, and a status change
        with no store write still builds it again."""
        import json
        self.store.create(IDLE)
        window = type(self.window)(**{**vars(self.window), "node_id": "hud.settings"})
        setting = next(s for s in self.host.registry.extras if self.store.get(s)["fields"].get("records"))
        said = [self.runner.row_status]
        self.host.registry.extras[setting] = lambda row: said[0](row)

        def status():
            model = self.host.model_for(window)
            json.dumps(model)  # What the page is sent: no callables in it.
            group = next(g for g in model["settings"]["groups"] if g["id"] == "settings.services")
            return next(r for r in group["rows"][0]["rows"] if r["label"] == "idle")["status"]
        self.assertEqual(status()["state"], self.runner.row_status({"name": "idle"})["status"]["state"])
        said[0] = lambda row: {"status": {"state": "running", "text": "Enabled, running"}}  # The runner's state now.
        self.assertEqual(status(), {"state": "running", "text": "Enabled, running"})


if __name__ == "__main__":
    unittest.main()
