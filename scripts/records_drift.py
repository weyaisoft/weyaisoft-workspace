# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code Stop hook: refuse to end a turn while Capsuleer's records lag behind the work.

Reads the hook's JSON from stdin and checks, with Git only (no network):

1. merges: every first-parent merge on origin/main newer than the newest recorded merge is named in changelog.yaml
   by its 8-character commit (a merge that changed changelog.yaml itself counts as recorded);
2. verified: no task in memory.yaml's active_tasks has status verified (finished tasks move to the changelog);
3. branches: every work branch checked out in a worktree (named <kind>/<slug>, committed to in the last
   LOOKBACK_DAYS, ahead of origin/main with changes outside the records) is named in memory.yaml or changelog.yaml.

The records counted are origin/main's plus those committed on any local branch ahead of it, so work recorded on a
pull request that hasn't merged yet counts. On drift it prints {"decision": "block", "reason": ...}, which keeps the
turn going with the list of what to record. If the turn was already kept going once (stop_hook_active), it lets the
turn end and only warns, so it can never trap a session. Any failure of its own (no Git, no PyYAML, unreadable
input) lets the turn end: the hook guards records, it never blocks work by breaking.

    python -B scripts/records_drift.py < hook.json
"""
import json
import re
import subprocess
import sys

LOOKBACK_DAYS = 14
RECORDS = {"memory.yaml", "decisions.yaml", "patterns.yaml", "changelog.yaml", "PRD/triage.md", "PRD/traceability.yaml"}
WORK_BRANCH = re.compile(r"^(feat|fix|records|tools|skills|solo|chore)/[\w.-]+$")
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def git(root, *args):
    """One git command's stdout, or None when it fails."""
    done = subprocess.run(["git", "-C", root, *args], capture_output=True, text=True, encoding="utf-8",
                          errors="replace", creationflags=HIDDEN)
    return done.stdout if done.returncode == 0 else None


def ahead_branches(run):
    """Local work branches (named <kind>/<slug>) with commits not on origin/main, newest first."""
    out = run("for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads") or ""
    work = [b for b in out.split() if WORK_BRANCH.match(b)]
    return [b for b in work if (run("rev-list", "--count", f"origin/main..{b}") or "0").strip() != "0"]


def texts(run, path, branches):
    """The file's text on origin/main and on each given branch that changed it, as one list."""
    found = [run("show", f"origin/main:{path}") or ""]
    for branch in branches:
        if run("diff", "--name-only", f"origin/main...{branch}", "--", path):
            found.append(run("show", f"{branch}:{path}") or "")
    return found


def unrecorded_merges(run, changelogs):
    """Merges on origin/main newer than the newest recorded one that no changelog names. A merge is recorded when a
    changelog names its 8-character commit or when it changed changelog.yaml itself (a records merge). Merges older
    than the newest recorded one are history: changelog entries before 2026-11-04 didn't name commits."""
    log = run("log", "origin/main", "--first-parent", "--merges", f"--since={LOOKBACK_DAYS} days ago", "-m",
              "--name-only", "--format=@@%H %s")
    missing = []
    for block in (log or "").split("@@")[1:]:  # newest first
        head, *files = block.strip().splitlines()
        sha, _, subject = head.partition(" ")
        if any(sha[:8] in text for text in changelogs) or "changelog.yaml" in files:
            break
        missing.append(f"{sha[:8]} {subject}")
    return missing


def verified_tasks(memories, load):
    """Active task ids marked verified in every memory.yaml version (one fixed version clears it)."""
    sets = []
    for text in memories:
        try:
            tasks = (load(text) or {}).get("active_tasks") or []
        except Exception:
            continue
        sets.append({t.get("id") for t in tasks if isinstance(t, dict) and t.get("status") == "verified"})
    return sorted(set.intersection(*sets)) if sets else []


def unrecorded_branches(run, records):
    """Work branches in worktrees whose name no memory.yaml or changelog.yaml version mentions."""
    listing = run("worktree", "list", "--porcelain") or ""
    branches = [line.split("refs/heads/", 1)[1] for line in listing.splitlines() if line.startswith("branch refs/heads/")]
    missing = []
    for branch in branches:
        if not WORK_BRANCH.match(branch) or any(branch in text for text in records):
            continue
        if not (run("log", "-1", f"--since={LOOKBACK_DAYS} days ago", "--format=%H", branch) or "").strip():
            continue
        changed = (run("diff", "--name-only", f"origin/main...{branch}") or "").split()
        if any(path not in RECORDS for path in changed):
            missing.append(branch)
    return missing


def drift(root, run=None, load=None):
    """The list of record gaps, each a line owner would understand."""
    run = run or (lambda *args: git(root, *args))
    if load is None:
        import yaml
        load = yaml.safe_load
    branches = ahead_branches(run)
    changelogs, memories = texts(run, "changelog.yaml", branches), texts(run, "memory.yaml", branches)
    gaps = [f"changelog.yaml doesn't record merge {m}" for m in unrecorded_merges(run, changelogs)]
    gaps += [f"memory.yaml still lists finished task {t} as active; move it to the changelog" for t in verified_tasks(memories, load)]
    gaps += [f"branch {b} has work but no task in memory.yaml or changelog entry names it"
             for b in unrecorded_branches(run, memories + changelogs)]
    return gaps


def main(stdin=sys.stdin, stdout=sys.stdout):
    try:
        event = json.load(stdin)
        root = (git(event.get("cwd") or ".", "rev-parse", "--show-toplevel") or "").strip()
        if not root:
            return 0
        gaps = drift(root)
    except Exception as error:  # the hook never blocks work by failing
        print(f"records_drift: skipped ({error})", file=sys.stderr)
        return 0
    if not gaps:
        return 0
    listing = "\n".join(f"- {g}" for g in gaps)
    if event.get("stop_hook_active"):
        json.dump({"systemMessage": f"Records are still behind the work:\n{listing}"}, stdout)
    else:
        json.dump({"decision": "block", "reason": "The records are behind the work. Update them (skill capsuleer-records) "
                                                  f"before ending the turn:\n{listing}"}, stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
