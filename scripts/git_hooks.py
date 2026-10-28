#!/usr/bin/env python3
# trace: BRN-0006 REQ-0006 ARC-0006 IMP-0006 TST-0006
"""Checks that Git runs before a commit or a push leaves this checkout. The shims in .githooks call it.

Usage:
  python scripts/git_hooks.py pre-commit      refuse a commit whose staged lines or file names look like a secret
  python scripts/git_hooks.py pre-push        validate the records and run the regression tests (stdin: Git's refs)

pre-commit checks only what is being added, so it is fast and every commit takes it, seats' included. A line that
holds a deliberate example can carry `pragma: allowlist secret`. Findings name the file and line and mask the value.

pre-push runs validate_traceability.py --base origin/main, the failure-log check and the fail-fast regression tests,
the same checks as the Traceability pull request check. When the push changes a capsule, schema or compiler file
since origin/main, by the rule ci_paths.py gives CI's Cargo steps (or when Git can't tell), it then runs capc over
CAS with cas_pipeline.py. They read the working tree, so they run only when the pushed commit is the checked-out
HEAD and the tree is clean; any other push is let through with a note, and the pull request check still covers it.

Turn the hooks on once per clone: git config core.hooksPath .githooks. Standard library only; every child process
starts hidden.

The hook's own Git commands preserve Git's environment, including the index selected for this commit.
Pre-push check processes receive no inherited GIT_* variables, so their temporary repositories stay isolated.
"""
import os
from pathlib import Path
import re
import subprocess
import sys

import ci_paths  # standard library only, like this script

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows
ALLOW = "pragma: allowlist secret"
ZERO = re.compile(r"^0+$")
SECRETS = [
    ("private key", re.compile(r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----")),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})")),
    ("API key", re.compile(r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}")),
    ("AWS access key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("credential assignment", re.compile(
        r"(?i)\b(?:api[_-]?key|secret|token|password|passwd)\b[\"']?\s*[:=]\s*[\"']([^\"'\s]{12,})[\"']")),
]
SECRET_FILES = re.compile(r"(?i)(?:^|/)(?:\.env(?:\.[^/]+)?|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx))$")
SAFE_FILES = re.compile(r"(?i)(?:^|/)\.env\.(?:example|sample|template)$")


def git_environment():
    """Keep the process environment except Git's inherited repository and config overrides."""
    return {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}


def run(args, cwd=None, stdin=None, env=None):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                          stdin=stdin, env=env, creationflags=HIDDEN)


def mask(value):
    return value[:4] + "..." if len(value) > 8 else "..."


def scan_diff(diff):
    """Findings in a `git diff -U0` text: (path, line number, kind, masked value) for each added line that looks
    like a secret."""
    findings, path, line_no, in_hunk = [], None, 0, False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            in_hunk = False  # a file's headers follow; until its first @@, "+++ " names the file
        elif line.startswith("+++ ") and not in_hunk:
            name = line[4:].strip('"')  # Git quotes paths with unusual characters
            path = name[2:] if name.startswith("b/") else None
        elif line.startswith("@@"):
            in_hunk = True
            m = re.search(r"\+(\d+)", line)
            line_no = int(m.group(1)) if m else 0
        elif line.startswith("+") and path:
            text = line[1:]
            if ALLOW not in text:
                for kind, pattern in SECRETS:
                    m = pattern.search(text)
                    if m:
                        findings.append((path, line_no, kind, mask(m.group(m.lastindex or 0))))
                        break
            line_no += 1
    return findings


def secret_files(paths):
    return [p for p in paths if SECRET_FILES.search(p) and not SAFE_FILES.search(p)]


def pre_commit(root):
    names = run(["git", "diff", "--cached", "--name-only", "-z", "--diff-filter=ACMRT"], cwd=root)
    # Explicit prefixes: diff.noprefix or diff.mnemonicPrefix would otherwise change the "+++ b/" headers we parse.
    # --no-textconv and --text: scan the staged bytes, not what a diff driver shows or a "-diff"/binary attribute hides.
    diff = run(["git", "diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--text",
                "--diff-filter=ACMRT", "--src-prefix=a/", "--dst-prefix=b/"], cwd=root)
    for result in (names, diff):
        if result.returncode:  # an empty diff from a failed command would pass as "no secrets"
            print(f"pre-commit: couldn't read the staged changes, so nothing was scanned and the commit is refused:\n"
                  f"{result.stderr.strip()}\nFix the Git error above, then commit again.")
            return 1
    files = secret_files([p for p in names.stdout.split("\0") if p])
    findings = scan_diff(diff.stdout)
    for path in files:
        print(f"pre-commit: {path} looks like a secrets file; keep it out of Git (only .env.example is tracked)")
    for path, line_no, kind, shown in findings:
        print(f"pre-commit: {path}:{line_no} looks like a {kind} ({shown})")
    if files or findings:
        print(f"Remove it, or add '{ALLOW}' to a line that is a deliberate example, then commit again.")
        return 1
    return 0


def pushes_to_check(lines, head):
    """From pre-push's stdin, the local commits being pushed (deletions skipped), and whether each is HEAD."""
    pushed = []
    for line in lines:
        parts = line.split()
        if len(parts) == 4 and not ZERO.match(parts[1]):
            pushed.append((parts[0], parts[1], parts[1] == head))
    return pushed


# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013
def cas_inputs_changed(root):
    """Whether HEAD changes a capsule, schema or compiler file since it left origin/main. Unknown counts as yes."""
    base = run(["git", "merge-base", "origin/main", "HEAD"], cwd=root)
    if base.returncode:
        return True
    try:
        return ci_paths.needs_compiled_checks(ci_paths.changed_paths(base.stdout.strip(), "HEAD", root))
    except (OSError, subprocess.CalledProcessError):
        return True


def pre_push(root, stdin_lines):
    head = run(["git", "rev-parse", "HEAD"], cwd=root).stdout.strip()
    pushed = pushes_to_check(stdin_lines, head)
    if not pushed:
        return 0
    if not all(is_head for _, _, is_head in pushed):
        others = ", ".join(ref for ref, _, is_head in pushed if not is_head)
        print(f"pre-push: not checking {others}: it isn't the checked-out HEAD; the pull request check covers it")
        return 0
    if run(["git", "status", "--porcelain"], cwd=root).stdout.strip():
        print("pre-push: not checking: the working tree has changes or untracked files, so the checks wouldn't "
              "test what is pushed; the pull request check covers it")
        return 0
    checks = [
        ("traceability", [sys.executable, "-B", "scripts/validate_traceability.py", "--base", "origin/main"]),
        ("failure log", [sys.executable, "-B", "scripts/failure_log.py"]),
        ("regression tests", [sys.executable, "-B", "-m", "unittest", "discover", "-s", "scripts/tests", "-f"]),
    ]
    if cas_inputs_changed(root):
        checks.append(("CAS capsules", [sys.executable, "-B", "scripts/cas_pipeline.py"]))
    else:
        print("pre-push: no capsule, schema or compiler file changed since origin/main, so capc was not run")
    for name, args in checks:
        result = run(args, cwd=root, stdin=subprocess.DEVNULL, env=git_environment())
        if result.returncode:
            print(f"pre-push: {name} failed, so nothing was pushed:")
            print((result.stdout + result.stderr).strip()[-4000:])
            return 1
        print(f"pre-push: {name} passed")
    return 0


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    root = Path(run(["git", "rev-parse", "--show-toplevel"]).stdout.strip() or os.getcwd())
    if argv[:1] == ["pre-commit"]:
        return pre_commit(root)
    if argv[:1] == ["pre-push"]:
        return pre_push(root, sys.stdin.read().splitlines())
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main())
