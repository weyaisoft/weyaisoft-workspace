import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jsonschema import Draft202012Validator
from sieve_harness.contracts import strict_json


ROOT = Path(__file__).resolve().parents[1]
CONTRACT = "urn:sieve-harness:development-continuation:1"
VALIDATOR = Draft202012Validator(strict_json((ROOT / "templates/schemas/continuation.schema.json").read_text()))
MARKER = "<!-- sieve-continuation:"
DECLARATION = re.compile(r"<!-- sieve-continuation:\s*(\{.*\})\s*-->\s*\Z", re.DOTALL)
GUIDANCE = (
    "Before ending, assess the current authorized task. Continue any executable authorized next step; "
    "do not hand it back as a recommendation. Never invent work or extend authorization. "
    "End the final message with one HTML comment: "
    '<!-- sieve-continuation: {"schema_version":1,"disposition":"continue",'
    '"next_step":"Concrete action.","reason":"Why this disposition applies."} -->. '
    "Use continue for authorized executable work; complete only when no next step remains (next_step:null); "
    "recommendation only for new work outside the completed task; blocked for an observed external blocker; "
    "needs_owner for a material decision/required approval; paused only for an explicit Owner pause. "
    "Explain blockers, decisions and pauses in the visible response. For each non-null next_step include "
    "an identical visible line 'Next step: <next_step>'. Stop rejects missing/invalid declarations and "
    "continues actionable work even after an earlier hook continuation. User interruption still stops execution. "
    "The declaration is your truthful assertion; it does not prove completion independently."
)


def block(reason):
    return {"decision": "block", "reason": reason}


def evaluate(event):
    cwd = Path(event.get("cwd", "")).resolve()
    if not cwd.is_relative_to(ROOT):
        return {}
    name = event.get("hook_event_name")
    if name in ("SessionStart", "UserPromptSubmit"):
        return {"hookSpecificOutput": {"hookEventName": name, "additionalContext": GUIDANCE}}
    if name != "Stop":
        return {}
    message = event.get("last_assistant_message")
    if not isinstance(message, str) or message.count(MARKER) != 1:
        return block("A valid continuation declaration is required. " + GUIDANCE)
    match = DECLARATION.search(message)
    if not match:
        return block("Put one continuation declaration at the end of the final message. " + GUIDANCE)
    try:
        declaration = strict_json(match.group(1))
        if not VALIDATOR.is_valid(declaration):
            raise ValueError("Invalid continuation declaration")
    except (ValueError, OSError):
        return block("The continuation declaration is invalid. " + GUIDANCE)
    visible = message[:match.start()].strip()
    step = declaration["next_step"]
    reason = declaration["reason"].strip()
    if step is not None:
        if step != step.strip() or step.casefold().strip(" .") in ("none", "n/a", "nothing", "no next step"):
            return block("Supply a concrete next step; use null only for completion or explicit pause. " + GUIDANCE)
        if "Next step: " + step not in visible.splitlines():
            return block("State the declared next step as an identical visible 'Next step: ...' line.")
    if not visible:
        return block("Provide a visible response, not only a continuation declaration.")
    disposition = declaration["disposition"]
    if disposition in ("blocked", "needs_owner", "paused") and reason not in visible:
        return block("Explain the declared blocker, Owner decision or pause in the visible response.")
    if disposition == "continue":
        return block("Continue the authorized work now: " + step + " Reason: " + reason)
    return {}


def main():
    try:
        event = strict_json(sys.stdin.read())
        if not isinstance(event, dict):
            raise ValueError("Hook input must be an object")
        result = evaluate(event)
    except (ValueError, OSError, TypeError):
        result = block("The continuation hook could not validate its input. " + GUIDANCE)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
