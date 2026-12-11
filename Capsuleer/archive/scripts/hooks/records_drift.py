# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code Stop hook: refuse to end a turn while Capsuleer's records lag behind the work.

Reads the hook's JSON from stdin and checks committed refs with Git only (no fetch, no network):

1. merges: every first-parent merge on origin/main newer than the newest recorded merge is named in changelog.yaml
   by its 8-character commit (a merge that changed changelog.yaml itself counts as recorded);
2. verified: no active task in memory.yaml is still verified, counting main's copy and each active branch's changes
   since it left main (finished tasks move to the changelog);
3. branches: every active work branch has its name in memory.yaml or changelog.yaml.

An active work branch is one checked out in a worktree, named <kind>/<slug> outside the non-work kinds (seat,
spike, experiment, eval) and ahead of origin/main. Records committed on
active branches count as well as origin/main's, so work recorded on an unmerged pull request counts; the merge and
branch checks take the union; the verified check reads each branch's memory.yaml against the commit where it left
main. Uncommitted edits don't count: commit the
records before the turn ends.

On drift it prints {"decision": "block", "reason": ...}, which keeps the turn going with the list of what to
record. If the turn was already kept going once (stop_hook_active), it lets the turn end and only warns, so it can
never trap a session. Any failure of its own (no Git, no origin/main, no PyYAML, unreadable input) lets the turn
end: the hook guards the records, it never blocks work by breaking.

    python -B scripts/records_drift.py < hook.json
"""
import json
import re
import subprocess
import sys

RECORDS = {"memory.yaml", "decisions.yaml", "patterns.yaml", "changelog.yaml", "PRD/triage.md", "PRD/traceability.yaml"}
NOT_WORK = {"seat", "spike", "experiment", "eval"}
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def git(root, *args):
    """One git command's stdout, or None when it fails."""
    done = subprocess.run(["git", "-C", root, *args], capture_output=True, text=True, encoding="utf-8",
                          errors="replace", creationflags=HIDDEN)
    return done.stdout if done.returncode == 0 else None


def is_work_branch(name):
    kind, slash, slug = name.partition("/")
    return bool(slash and slug and kind and kind not in NOT_WORK)


def active_branches(run):
    """Work branches checked out in a worktree and ahead of origin/main."""
    listing = run("worktree", "list", "--porcelain") or ""
    found = []
    for line in listing.splitlines():
        if not line.startswith("branch refs/heads/"):
            continue
        branch = line.split("refs/heads/", 1)[1]
        if not is_work_branch(branch):
            continue
        if (run("rev-list", "--count", f"origin/main..{branch}") or "0").strip() != "0":
            found.append(branch)
    return found


def copies(run, path, branches):
    """The file's text on origin/main and on each branch that changed it."""
    found = [run("show", f"origin/main:{path}") or ""]
    for branch in branches:
        if run("diff", "--name-only", f"origin/main...{branch}", "--", path):
            found.append(run("show", f"{branch}:{path}") or "")
    return found


def unrecorded_merges(run, changelogs):
    """Merges on origin/main newer than the newest recorded one that no changelog names. Older merges are history:
    changelog entries before 2026-11-04 didn't name commits."""
    log = run("log", "origin/main", "--first-parent", "--merges", "-m",
              "--name-only", "-z", "--format=%x01%H %s")
    missing = []
    for block in (log or "").split("\x01")[1:]:  # newest first
        head, *rest = block.split("\x00")  # %x01<sha> <subject>\0\n<file>\0<file>\0 ...
        files = [f.strip("\n") for f in rest if f.strip("\n")]
        sha, _, subject = head.strip("\n").partition(" ")
        if not re.fullmatch(r"[0-9a-f]{40}", sha):
            continue
        if any(sha[:8] in text for text in changelogs) or "changelog.yaml" in files:
            break
        missing.append(f"{sha[:8]} {subject}")
    return missing


def task_status(memory, load):
    """{task id: status} for the active tasks in one memory.yaml text; unreadable text or ids count as none."""
    try:
        tasks = (load(memory) or {}).get("active_tasks") or []
    except Exception:
        return {}
    return {str(t["id"]): t.get("status") for t in tasks if isinstance(t, dict) and t.get("id") is not None}


def verified_tasks(run, branches, load):
    """Tasks still verified once every active branch's own memory.yaml changes are counted. Each branch is read
    against the commit where it left main, so a branch older or newer than main can neither hide a task main
    verified nor resurrect one main has moved: main's verified tasks, minus those a branch removed or reopened since
    it branched, plus those a branch itself marked verified since then."""
    verified = {t for t, status in task_status(run("show", "origin/main:memory.yaml") or "", load).items()
                if status == "verified"}
    for branch in branches:
        if not run("diff", "--name-only", f"origin/main...{branch}", "--", "memory.yaml"):
            continue
        base = (run("merge-base", "origin/main", branch) or "").strip()
        before = task_status(run("show", f"{base}:memory.yaml") or "", load) if base else {}
        after = task_status(run("show", f"{branch}:memory.yaml") or "", load)
        verified -= {t for t in before if after.get(t) != before[t] and after.get(t) != "verified"}
        verified |= {t for t, status in after.items() if status == "verified" and before.get(t) != "verified"}
    return sorted(verified)


def named(branch, texts):
    """Whether a branch name appears whole (not inside a longer name) in any of the texts."""
    # Whole name only: not inside feat/zoom-out or prefix/feat/zoom, but origin/feat/zoom and a full stop after it count.
    pattern = re.compile(rf"(?:(?<![\w/.-])|(?<=origin/)){re.escape(branch)}(?![\w/-]|\.\w)")
    return any(pattern.search(text) for text in texts)


def unrecorded_branches(run, branches, records):
    missing = []
    for branch in branches:
        if named(branch, records):
            continue
        changed = (run("diff", "--name-only", f"origin/main...{branch}") or "").split()
        if any(path not in RECORDS for path in changed):
            missing.append(branch)
    return missing


def drift(root, run=None, load=None):
    """The list of record gaps, each a line owner would understand."""
    run = run or (lambda *args: git(root, *args))
    if run("rev-parse", "--verify", "--quiet", "origin/main") is None:
        return []
    if load is None:
        import yaml
        load = yaml.safe_load
    branches = active_branches(run)
    changelogs = copies(run, "changelog.yaml", branches)
    memories = copies(run, "memory.yaml", branches)
    gaps = [f"changelog.yaml doesn't record merge {m}" for m in unrecorded_merges(run, changelogs)]
    gaps += [f"memory.yaml still lists finished task {t} as active; move it to the changelog"
             for t in verified_tasks(run, branches, load)]
    gaps += [f"branch {b} has work but no task in memory.yaml or changelog entry names it"
             for b in unrecorded_branches(run, branches, memories + changelogs)]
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
        json.dump({"decision": "block", "reason": "The records are behind the work. Update and commit them "
                                                  f"(skill capsuleer-records) before ending the turn:\n{listing}"}, stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
