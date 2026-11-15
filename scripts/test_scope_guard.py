"""Refuses a package-wide test command unless it says why the change is wide.

A PreToolUse hook for Bash and PowerShell (.claude/settings.json). The owner's rule (AGENTS.md, DEC-0011): impact picks
the tests, the fewest that prove the change; a wide run only for shared core, the storage contract, schema or
migrations, build or dependencies, or test infrastructure, or when the owner asks.

Refused: `pnpm test:core`, `test:react`, `test:convex` or `test:server` with no test folder or file named, and
`pnpm check:repo` and `pnpm test:browser`. Allowed when the same command sets EVO_WIDE_TESTS to the reason, for example
`EVO_WIDE_TESTS="storage contract changed" pnpm test:core --bail 1`.

Reads the hook's JSON on standard input. Exit 0 lets the command run; exit 2 refuses it and the text on standard error
is shown to the agent. It cannot see inside a script file a command runs.
"""
import json
import re
import sys

# The arguments end at a command separator or a redirect, so a log file's name is not taken for a test folder.
PACKAGE_RUN = re.compile(r"\bpnpm\s+(?:run\s+)?(test:(?:core|react|convex|server))\b([^\n;&|<>]*)")
WHOLE_RUN = re.compile(r"\bpnpm\s+(?:run\s+)?(check:repo|test:browser)\b")
REASON = re.compile(r"EVO_WIDE_TESTS\s*=\s*['\"]?([^'\"\n;&|]{12,})")


def names_tests(arguments: str) -> bool:
    """True when the arguments name a test folder, file or test name: anything that is not a flag or a flag's number."""
    for token in arguments.split():
        if token == "--" or token.startswith("-") or token.isdigit():
            continue
        return True
    return False


QUOTED = re.compile(r'"(?:\\.|[^"\\])*"|\'[^\']*\'')


def refusal(command: str):
    if REASON.search(command):
        return None
    # A command named inside a quoted string (a commit message, a search pattern) is text, not a run.
    command = QUOTED.sub('""', command)
    whole = WHOLE_RUN.search(command)
    if whole:
        return f"`pnpm {whole.group(1)}` is the whole suite."
    for match in PACKAGE_RUN.finditer(command):
        if not names_tests(match.group(2)):
            return f"`pnpm {match.group(1)}` with no test folder or file named runs the whole package."
    return None


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        return 0
    command = (payload.get("tool_input") or {}).get("command")
    if not isinstance(command, str):
        return 0
    why = refusal(command)
    if why is None:
        return 0
    sys.stderr.write(
        "Refused by scripts/test_scope_guard.py: " + why + " The owner's rule is that impact picks the tests, the "
        "fewest that prove the change. Name the test folders or files that cover what changed, for example "
        "`pnpm test:core test/email --bail 1`. If the change is wide (shared core, the storage contract, schema or "
        "migrations, build or dependencies, test infrastructure) or the owner asked for the run in his own words, "
        'say so in the command: EVO_WIDE_TESTS="<which of those, and why>" pnpm test:core --bail 1. Do not rerun at '
        "a hand-over what already passed on the same commit.\n"
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
