"""Issue 196: an agent in any T3 thread id form can use the HUD's tools, and its answer goes to that same thread.

The forms are read from T3 Code's source (apps/server/src, packages/provider-core/src/server/IdAllocator.ts):
  plain         web and mobile threads: a UUID (apps/web/src/lib/utils.ts newThreadId)
  mcp:<uuid>    a thread an agent starts with t3_thread_launch (mcp/threadAccess.ts newCommandId; ThreadId = commandId)
  mcp:launch:<64 hex>   the same with a clientRequestId (mcp/toolkits/project/handlers.ts launchCommandId)
  mcp:<uuid>:fork       a thread forked by an agent (mcp/toolkits/thread/handlers.ts `${commandId}:fork`)
  delegated child       thread:delegated-task: + encodeURIComponent("command:mcp:<uuid>:delegate-task:" +
                        encodeURIComponent(requestKey)) (IdAllocator.ts joinId/encodePart, mcp/OrchestratorMcpService.ts
                        stableCommandId/stablePart; <uuid> is McpSessionRegistry's random.uuidV4(); requestKey is the
                        delegate_task clientRequestId, or a uuid when none is given)
A delegated child's id holds `%`, which a .cmd launch refuses (see below), so T3 is started directly from its launcher.
"""
import base64
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core.store import SEED, Store, StoreError
from synapse_hud.service import tokens
from synapse_hud.service.providers import IdentityError, LauncherError, Providers, T3, read_launcher, run_hidden

UUID = "5a800eab-77be-49da-aed7-701bd2161e19"
HEX64 = "0123456789abcdef" * 4
PLAIN = "3f2b8c1e-9d4a-4b6e-8f10-2a7c5d9e1b34"
OLD_PATTERN = "[A-Za-z0-9][A-Za-z0-9-]{0,99}"
FORMS = {
    "plain": PLAIN,
    "mcp": f"mcp:{UUID}",
    "mcp launch": f"mcp:launch:{HEX64}",
    "mcp fork": f"mcp:{UUID}:fork",
}
DELEGATED = f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3A{UUID}"
DELEGATED_FORMS = {  # What T3 makes from a uuid key, a slug key and a key holding a space and a colon (encoded twice).
    "delegated child": DELEGATED,
    "delegated slug key": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Areview-v0.2.0_x~(1)!*'",
    "delegated encoded key": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Aa%2520b%253Ac",
}
REFUSED = {
    "delegated upper case uuid": f"thread:delegated-task:command%3Amcp%3A{UUID.upper()}%3Adelegate-task%3Ax",
    "delegated empty key": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3A",
    "delegated key encoded once": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Aa%20b",
    "delegated key lower case hex": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Aa%252f",
    "delegated colon raw": f"thread:delegated-task:command:mcp:{UUID}:delegate-task:x",
    "delegated other task": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Aother%3Ax",
    "delegated key with space": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Ax y",
    "delegated key with ampersand": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Ax&calc",
    "delegated key with newline": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Ax\n",
    "delegated key with quote": f'thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3Ax"',
    "delegated key with slash": f"thread:delegated-task:command%3Amcp%3A{UUID}%3Adelegate-task%3A../x",
    "mcp without a uuid": "mcp:",
    "mcp with a short uuid": "mcp:5a800eab-77be",
    "mcp upper case": f"mcp:{UUID.upper()}",
    "mcp fork twice": f"mcp:{UUID}:fork:fork",
    "mcp launch short": "mcp:launch:0123",
    "mcp launch long": f"mcp:launch:{HEX64}0",
    "other prefix": f"thread:{UUID}",
    "trailing newline": f"mcp:{UUID}\n",
    "space": f"mcp:{UUID} x",
    "ampersand": f"mcp:{UUID}&calc",
    "pipe": f"mcp:{UUID}|calc",
    "quote": f'mcp:{UUID}"',
    "caret": f"mcp:{UUID}^",
    "percent": f"mcp:{UUID}%41",
    "leading dash (an option)": "--help",
    "colon first": f":{UUID}",
    "path": "mcp:../x",
}


def header(value):
    raw = json.dumps({"env": {"T3CODE_THREAD_ID": value}}).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


class ThreadIdTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-t3ids-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.providers = Providers(self.store, None, environ={})

    def test_every_real_form_is_accepted_and_kept_exactly(self):
        for name, value in {**FORMS, **DELEGATED_FORMS}.items():
            with self.subTest(name):
                got = self.providers.identify(header(value))
                self.assertEqual((got["provider"], got["target"]), ("provider.t3", value))

    def test_a_value_outside_the_forms_is_refused(self):
        for name, value in REFUSED.items():
            with self.subTest(name), self.assertRaisesRegex(IdentityError, "does not match provider.t3's target_pattern"):
                self.providers.identify(header(value))

    def test_answer_to_takes_the_same_forms_and_no_others(self):
        for name, value in {**FORMS, **DELEGATED_FORMS}.items():
            with self.subTest(name):
                tokens.check_answer_to(self.store, {"provider": "provider.t3", "target": value})
        for name, value in REFUSED.items():
            with self.subTest(name), self.assertRaises(StoreError):
                tokens.check_answer_to(self.store, {"provider": "provider.t3", "target": value})

    def test_the_command_line_for_each_form_is_the_target_as_one_argument(self):
        """t3 thread send <id> - (the line on stdin) and t3 thread show --json <id>: T3's CLI takes the id as one
        argument and decodes it as any trimmed non-empty string (apps/server/src/cli/thread.ts decodeThreadId)."""
        for name, value in FORMS.items():
            with self.subTest(name):
                calls = []

                def run(argv, stdin, timeout):
                    calls.append((argv, stdin))
                    return 0, json.dumps({"thread": {"threadId": value}}), ""

                cmd = ["t3"]
                T3(run).send(cmd, value, "line", 5)
                T3(run).status(cmd, value, 5)
                self.assertEqual(calls[0], (["t3", "thread", "send", value, "-"], "line"))
                self.assertEqual(calls[1][0], ["t3", "thread", "show", "--json", "--messages", "1", value])

    def test_a_batch_launch_takes_each_form_and_refuses_the_delegated_one(self):
        """t3.cmd is a batch file: run_hidden starts it with each accepted id as an argument, and not with one that
        holds a character cmd.exe reads (the % of a delegated child's id)."""
        stub = self.tmp / "t3.cmd"
        stub.write_text("@echo off\r\necho %*\r\n", encoding="ascii")  # t3.cmd's own `%*` argument pass-through.
        for name, value in FORMS.items():
            with self.subTest(name):
                code, out, _ = run_hidden([str(stub), "thread", "send", value, "-"], "", 15)
                self.assertEqual(code, 0)
                self.assertEqual(out.split(), ["thread", "send", value, "-"])
        code, _, why = run_hidden([str(stub), "thread", "send", DELEGATED, "-"], "", 15)
        self.assertIsNone(code)
        self.assertIn("not started", why)

    def launcher(self, exe=None, entry=None, lines=None, name="t3.cmd"):
        """A launcher in the exact form T3 Code writes (apps/desktop/src/app/DesktopCliShim.ts renderCliShim, windows)."""
        exe, entry = str(exe or sys.executable), str(entry or self.tmp / "bin.mjs")
        Path(entry).touch()
        esc = lambda v: v.replace("%", "%%")  # noqa: E731
        path = self.tmp / name
        body = lines or [
            "@echo off", "rem Written by T3 Code: runs the desktop app's bundled t3 CLI.",
            "setlocal EnableExtensions DisableDelayedExpansion", f'set "T3CODE_CLI_PATH={esc(str(path))}"',
            f'if not defined T3CODE_HOME set "T3CODE_HOME={esc(str(self.tmp))}"', 'set "ELECTRON_RUN_AS_NODE=1"',
            'set "T3CODE_DESKTOP_CLI_LAUNCHER=1"', f'if exist "{esc(exe)}" goto run',
            "echo T3 Code has moved or been removed. Open the app once to update this command. 1>&2", "exit /b 127",
            ":run", f'"{esc(exe)}" "{esc(entry)}" %*', 'set "t3_exit=%ERRORLEVEL%"', "exit /b %t3_exit%", ""]
        path.write_text("\r\n".join(body), encoding="utf-8")
        return path

    def test_the_delegated_answer_command_line_is_the_direct_launch_with_the_id_as_one_argument(self):
        """The id's % never reaches a batch file: T3's program and script come from the launcher T3 wrote, the
        variables it sets are passed, and the id is one argument (shell off)."""
        stub = self.launcher()
        calls = []

        def run(argv, stdin, timeout, env=None):
            calls.append((argv, stdin, env))
            return 0, "", ""

        providers = Providers(self.store, None, run=run, environ={"T3CODE_CLI_PATH": str(stub)})
        cmd, runner, why = providers.launch(providers.record("provider.t3"))
        self.assertIsNone(why)
        self.assertEqual(cmd, [sys.executable, str(self.tmp / "bin.mjs")])
        self.assertEqual(T3(runner).send(cmd, DELEGATED, "line", 5), (True, None))
        argv, stdin, env = calls[0]
        self.assertEqual((argv, stdin), ([*cmd, "thread", "send", DELEGATED, "-"], "line"))
        self.assertEqual(env, {"T3CODE_CLI_PATH": str(stub), "T3CODE_HOME": str(self.tmp),
                               "ELECTRON_RUN_AS_NODE": "1", "T3CODE_DESKTOP_CLI_LAUNCHER": "1"})

    def test_a_started_direct_launch_gets_the_delegated_id_whole_and_the_variables(self):
        """Really started (a Python stand-in for T3's program): the id with its % arrives as one argument, a set
        T3CODE_HOME of the HUD's own is kept, and the line is on stdin."""
        script = self.tmp / "bin.py"
        script.write_text("import json, os, sys\nprint(json.dumps([sys.argv[1:], os.environ.get('ELECTRON_RUN_AS_NODE'),"
                          " os.environ.get('T3CODE_HOME'), sys.stdin.read()]))\n", encoding="utf-8")
        stub = self.launcher(entry=script)
        providers = Providers(self.store, None, environ={"T3CODE_CLI_PATH": str(stub), "T3CODE_HOME": "mine"})
        cmd, runner, _ = providers.launch(providers.record("provider.t3"))
        code, out, err = runner([sys.executable, str(script), "thread", "send", DELEGATED, "-"], "the line", 15)
        self.assertEqual(code, 0, err)
        self.assertEqual(json.loads(out), [["thread", "send", DELEGATED, "-"], "1", None, "the line"])

    def test_a_missing_moved_or_rewritten_t3_launcher_is_a_plain_error_and_nothing_runs(self):
        good = self.launcher().read_text(encoding="utf-8")
        batch = self.tmp / "x.cmd"
        batch.touch()
        cases = {
            "no launcher": (None, "cannot be read"),
            "program moved": (good.replace(sys.executable.replace("%", "%%"), str(self.tmp / "gone.exe")),
                              "moved or been removed"),
            "not T3's launcher": (good.replace("rem Written by T3 Code", "rem Written by someone"), "does not know"),
            "no marker at all": (good.replace("rem Written by T3 Code: runs the desktop app's bundled t3 CLI.\n", ""),
                                 "not the file"),
            "an unknown line": (good.replace("exit /b %t3_exit%", "exit /b %t3_exit%\r\ncalc"), "line this HUD does not know"),
            "an unlisted variable": (good.replace('set "ELECTRON_RUN_AS_NODE=1"', 'set "EXTRA=1"'), "does not list"),
            "a program not run directly": (good.replace(sys.executable.replace("%", "%%") + '" "', str(batch) + '" "')
                                           .replace(f'if exist "{sys.executable}"', f'if exist "{batch}"'),
                                           "does not start a program directly"),
        }
        for name, (text, words) in cases.items():
            with self.subTest(name):
                path = self.tmp / f"{name.replace(' ', '-')}.cmd"
                if text is not None:
                    path.write_text(text, encoding="utf-8")
                ran = []
                providers = Providers(self.store, None, run=lambda *a, **k: ran.append(a) or (0, "", ""),
                                      environ={"T3CODE_CLI_PATH": str(path)})
                record = providers.record("provider.t3")
                cmd, _, why = providers.launch(record)
                self.assertIsNone(cmd)
                self.assertIn(words, why)
                self.assertIn("open the T3 Code app once", why)
                self.assertEqual(providers._host_status(record, DELEGATED), "unknown")
                self.assertEqual(ran, [])

    def test_the_script_inside_t3s_server_archive_counts_as_there_only_while_the_archive_is(self):
        """T3's script is resources\\server.asar\\apps\\server\\dist\\bin.mjs: a path inside an archive file."""
        archive = self.tmp / "server.asar"
        archive.write_bytes(b"x")
        entry = archive / "apps" / "server" / "dist" / "bin.mjs"
        direct = Providers(self.store, None, environ={}).record("provider.t3")["fields"]["command"]["direct"]
        stub = self.launcher(entry=self.tmp / "unused.mjs")
        stub.write_text(stub.read_text(encoding="utf-8").replace(str(self.tmp / "unused.mjs"), str(entry)),
                        encoding="utf-8")
        self.assertEqual(read_launcher(stub, direct, {})[0], [sys.executable, str(entry)])
        archive.unlink()
        with self.assertRaisesRegex(LauncherError, "moved or been removed"):
            read_launcher(stub, direct, {})

    def test_herdr_keeps_its_plain_command(self):
        providers = Providers(self.store, None, environ={})
        cmd, run, why = providers.launch(providers.record("provider.herdr"))
        self.assertIsNone(why)
        self.assertEqual(cmd, providers.command(providers.record("provider.herdr")))
        self.assertIs(run, providers.run)

    def test_a_store_seeded_with_the_old_pattern_gets_the_new_one_on_load(self):
        """The live store was seeded before this change: load_seed merges a changed shipped record into it."""
        old = self.tmp / "old-seed"
        shutil.copytree(SEED, old)
        path = old / "providers" / "t3.json"
        rec = json.loads(path.read_text(encoding="utf-8"))
        rec["fields"]["target_pattern"] = OLD_PATTERN
        del rec["fields"]["command"]["direct"]
        path.write_text(json.dumps(rec), encoding="utf-8")
        live = Store(self.tmp / "live.db", assets=self.tmp / "live-assets")
        self.addCleanup(live.close)
        live.load_seed(old)
        providers = Providers(live, None, environ={})
        for value in (FORMS["mcp"], DELEGATED):
            with self.assertRaises(IdentityError):
                providers.identify(header(value))
        self.assertNotIn("direct", providers.record("provider.t3")["fields"]["command"])
        report = live.load_seed(SEED)
        self.assertIn("provider.t3", report["updated"] + report["merged"])
        for name, value in {**FORMS, **DELEGATED_FORMS}.items():
            with self.subTest(name):
                self.assertEqual(providers.identify(header(value))["target"], value)
        self.assertIn("direct", providers.record("provider.t3")["fields"]["command"])


if __name__ == "__main__":
    unittest.main()
