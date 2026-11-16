"""Issue 196: an agent in any T3 thread id form can use the HUD's tools, and its answer goes to that same thread.

The forms are read from T3 Code's source (apps/server/src, packages/provider-core/src/server/IdAllocator.ts):
  plain         web and mobile threads: a UUID (apps/web/src/lib/utils.ts newThreadId)
  mcp:<uuid>    a thread an agent starts with t3_thread_launch (mcp/threadAccess.ts newCommandId; ThreadId = commandId)
  mcp:launch:<64 hex>   the same with a clientRequestId (mcp/toolkits/project/handlers.ts launchCommandId)
  mcp:<uuid>:fork       a thread forked by an agent (mcp/toolkits/thread/handlers.ts `${commandId}:fork`)
A delegated child's id (thread:delegated-task:command%3Amcp%3A...) holds `%`, which a .cmd launch refuses (see below).
"""
import base64
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core.store import SEED, Store, StoreError
from synapse_hud.service import tokens
from synapse_hud.service.providers import IdentityError, Providers, T3, run_hidden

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
REFUSED = {
    "delegated child (holds %)": DELEGATED,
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
        for name, value in FORMS.items():
            with self.subTest(name):
                got = self.providers.identify(header(value))
                self.assertEqual((got["provider"], got["target"]), ("provider.t3", value))

    def test_a_value_outside_the_forms_is_refused(self):
        for name, value in REFUSED.items():
            with self.subTest(name), self.assertRaisesRegex(IdentityError, "does not match provider.t3's target_pattern"):
                self.providers.identify(header(value))

    def test_answer_to_takes_the_same_forms_and_no_others(self):
        for name, value in FORMS.items():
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

    def test_a_store_seeded_with_the_old_pattern_gets_the_new_one_on_load(self):
        """The live store was seeded before this change: load_seed merges a changed shipped record into it."""
        old = self.tmp / "old-seed"
        shutil.copytree(SEED, old)
        path = old / "providers" / "t3.json"
        rec = json.loads(path.read_text(encoding="utf-8"))
        rec["fields"]["target_pattern"] = OLD_PATTERN
        path.write_text(json.dumps(rec), encoding="utf-8")
        live = Store(self.tmp / "live.db", assets=self.tmp / "live-assets")
        self.addCleanup(live.close)
        live.load_seed(old)
        providers = Providers(live, None, environ={})
        with self.assertRaises(IdentityError):
            providers.identify(header(FORMS["mcp"]))
        report = live.load_seed(SEED)
        self.assertIn("provider.t3", report["updated"] + report["merged"])
        for name, value in FORMS.items():
            with self.subTest(name):
                self.assertEqual(providers.identify(header(value))["target"], value)
        with self.assertRaises(IdentityError):
            providers.identify(header(DELEGATED))


if __name__ == "__main__":
    unittest.main()
