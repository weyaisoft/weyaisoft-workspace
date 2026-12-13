import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("continuation_guard", ROOT / "scripts/continuation_guard.py")
guard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(guard)


class ContinuationGuardTests(unittest.TestCase):
    def event(self, disposition="continue", step="Run the focused check.", reason="Verification remains authorized."):
        declaration = {"schema_version": 1, "disposition": disposition, "next_step": step, "reason": reason}
        visible = reason + ("\nNext step: " + step if step is not None else "")
        return {"hook_event_name": "Stop", "cwd": str(ROOT), "stop_hook_active": False,
                "last_assistant_message": visible + "\n<!-- sieve-continuation: " + json.dumps(declaration) + " -->"}

    def test_continue_and_repeated_stop_are_blocked(self):
        event = self.event()
        for active in (False, True):
            event["stop_hook_active"] = active
            result = guard.evaluate(event)
            self.assertEqual("block", result["decision"])
            self.assertIn("Run the focused check.", result["reason"])

    def test_explicit_terminal_dispositions(self):
        for disposition in ("blocked", "needs_owner", "recommendation", "paused"):
            with self.subTest(disposition=disposition):
                self.assertEqual({}, guard.evaluate(self.event(disposition)))
        self.assertEqual({}, guard.evaluate(self.event("complete", None, "The requested task is complete.")))
        self.assertEqual({}, guard.evaluate(self.event("paused", None, "Owner explicitly requested a pause.")))

    def test_missing_malformed_duplicate_and_contradictory_declarations(self):
        event = self.event()
        original = event["last_assistant_message"]
        for message in (None, "Done.", original + " trailing", original + original,
                        original.replace('"schema_version": 1', '"schema_version": 2'),
                        original.replace('"schema_version": 1', '"schema_version": 1, "schema_version": 1'),
                        original.replace('"disposition": "continue"', '"disposition": "complete"'),
                        original.replace('"reason": "Verification remains authorized."', '"reason": "   "')):
            with self.subTest(message=message):
                event["last_assistant_message"] = message
                self.assertEqual("block", guard.evaluate(event)["decision"])

    def test_step_and_blocker_must_be_visible(self):
        for event in (self.event(), self.event("blocked")):
            event["last_assistant_message"] = event["last_assistant_message"].split("\n", 1)[1]
            self.assertEqual("block", guard.evaluate(event)["decision"])
        event = self.event()
        event["last_assistant_message"] = event["last_assistant_message"].replace("Next step:", "Later:", 1)
        self.assertEqual("block", guard.evaluate(event)["decision"])

    def test_placeholder_and_empty_actions_are_rejected(self):
        for step in ("none", "N/A", "  ", "", "No next step."):
            self.assertEqual("block", guard.evaluate(self.event("blocked", step))["decision"])

    def test_context_delivery_and_scope(self):
        for name in ("SessionStart", "UserPromptSubmit"):
            event = {"cwd": str(ROOT), "hook_event_name": name}
            self.assertEqual(guard.GUIDANCE, guard.evaluate(event)["hookSpecificOutput"]["additionalContext"])
        event = self.event()
        event["cwd"] = str(ROOT.parent / "Evo_Auth")
        self.assertEqual({}, guard.evaluate(event))
        event["cwd"] = str(ROOT)
        event["hook_event_name"] = "Interrupt"
        self.assertEqual({}, guard.evaluate(event))

    def test_actual_command_input_and_example(self):
        example = json.loads((ROOT / "templates/continuation.example.json").read_text())
        guard.VALIDATOR.validate(example)
        for value in (self.event(), [], {"hook_event_name": "Stop", "cwd": str(ROOT)}):
            result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/continuation_guard.py")],
                                    input=json.dumps(value), text=True, capture_output=True, check=True)
            self.assertEqual("block", json.loads(result.stdout)["decision"])


if __name__ == "__main__":
    unittest.main()
