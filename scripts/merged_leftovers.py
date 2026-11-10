# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code hook: clear away what a merge leaves behind, at once, and refuse to end a turn while any of it is left.

Runs after a Bash call that merged a pull request (`gh pr merge`) and on every Stop. It fetches the remote's default
branch, then, for this repository only:

1. removes each registered worktree, in the repository or beside it (a sibling folder named `<repo>-*`), whose
   commit is already in the default branch and that holds nothing uncommitted. A directory junction or link at its
   top two levels (app/node_modules points at a shared install) is unlinked first, so removing the worktree never
   reaches through it. The main checkout and a worktree on the default branch are never touched;
2. deletes local branches already merged into the default branch (git branch -d), never one checked out;
3. removes sibling `<repo>-*` folders that are not worktrees and hold nothing but junctions and empty folders
   (what a worktree leaves when its junction stopped `git worktree remove`).

A worktree that a running process names on its command line is in use (a test run inside it) and is left for a later
run. What it can't remove safely - a merged worktree with uncommitted work, a stray folder with files in it, a
removal that failed - it names, and on Stop it blocks the turn until that is dealt with. It never deletes anything
that isn't committed and merged, so nothing is lost. A failure of its own (no git, unreadable input) lets work go on.

    python -B scripts/merged_leftovers.py < hook.json
"""
import json
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def git(root, *args, check=True):
    return subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", check=check, creationflags=HIDDEN)


def repo_root(start):
    """The main repository's folder, from any worktree of it."""
    common = git(start, "rev-parse", "--path-format=absolute", "--git-common-dir").stdout.strip()
    return Path(common).parent


def default_ref(root):
    """The remote's default branch: (remote ref, branch name), from origin/HEAD, else origin/main."""
    found = git(root, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD", check=False).stdout.strip()
    branch = found.removeprefix("refs/remotes/origin/") if found else "main"
    return f"origin/{branch}", branch


def worktrees(root):
    """Registered worktrees, the main checkout first: path, head and branch."""
    found, entry = [], None
    for line in git(root, "worktree", "list", "--porcelain").stdout.splitlines() + [""]:
        if line.startswith("worktree "):
            entry = {"path": Path(line[9:]), "head": None, "branch": None}
        elif entry and line.startswith("HEAD "):
            entry["head"] = line[5:]
        elif entry and line.startswith("branch "):
            entry["branch"] = line[7:].removeprefix("refs/heads/")
        elif not line and entry:
            found.append(entry)
            entry = None
    return found


def merged(root, commit, tip):
    """True when commit is in the default branch and isn't its tip (a fresh branch made from it has no work yet)."""
    return commit != tip and git(root, "merge-base", "--is-ancestor", commit, tip, check=False).returncode == 0


def ours(root, path):
    """A worktree this hook may clear: inside the repository or in a sibling folder named after it."""
    path = Path(os.path.normcase(os.path.abspath(path)))
    repo = Path(os.path.normcase(os.path.abspath(root)))
    return repo in path.parents or (path.parent == repo.parent and path.name.startswith(repo.name + "-"))


def is_link(path):
    return path.is_symlink() or (hasattr(os.path, "isjunction") and os.path.isjunction(path))


def unlink_links(folder, depth=2):
    """Remove the junctions and links at the top `depth` levels of folder, without touching what they point at."""
    try:
        children = list(folder.iterdir())
    except OSError:
        return
    for child in children:
        if is_link(child):
            os.rmdir(child) if child.is_dir() else child.unlink()
        elif depth > 1 and child.is_dir():
            unlink_links(child, depth - 1)


def only_links(folder):
    """True when folder holds nothing but junctions, links and empty folders."""
    for top, dirs, files in os.walk(folder, followlinks=False):
        if files:
            return False
        dirs[:] = [d for d in dirs if not is_link(Path(top) / d)]
    return True


def uncommitted(tree):
    """True when a worktree holds work git doesn't have; an untracked junction or link (a shared install) is none."""
    for line in git(tree, "status", "--porcelain", "--untracked-files=normal", check=False).stdout.splitlines():
        entry = tree / line[3:].strip().strip('"').rstrip("/")
        if not (line.startswith("?? ") and (is_link(entry) or (entry.is_dir() and only_links(entry)))):
            return True
    return False


def remove_tree(path):
    def writable(func, target, _):
        os.chmod(target, stat.S_IWRITE)
        func(target)
    shutil.rmtree(path, onexc=writable)


def in_use(paths):
    """The paths a running process names on its command line (a test run inside a worktree)."""
    if not paths or os.name != "nt":
        return set()
    listed = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                             "Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }"],
                            capture_output=True, text=True, encoding="utf-8", errors="replace",
                            creationflags=HIDDEN).stdout.lower().replace("\\", "/")
    return {p for p in paths if str(p).lower().replace("\\", "/") in listed}


def sweep(root):
    """Clear what's merged; return (removed, left) as lines a person can read."""
    git(root, "fetch", "-q", "origin", check=False)
    ref, branch = default_ref(root)
    tip = git(root, "rev-parse", ref).stdout.strip()
    removed, left = [], []
    trees = worktrees(root)
    candidates = [t for t in trees[1:] if t["branch"] != branch and t["head"] and ours(root, t["path"])
                  and merged(root, t["head"], tip)]
    busy = in_use([t["path"] for t in candidates])
    for tree in candidates:
        path, name = tree["path"], tree["branch"] or f"detached at {tree['head'][:8]}"
        if path in busy:
            continue
        if path.exists() and uncommitted(path):
            left.append(f"worktree {path} ({name}) is merged but holds uncommitted work: commit or discard it, then "
                        f"remove it")
            continue
        if path.exists():
            unlink_links(path)
        done = git(root, "worktree", "remove", "--force", str(path), check=False)
        if path.exists():
            try:
                remove_tree(path)
            except OSError as error:
                left.append(f"worktree {path} ({name}) could not be removed: {(done.stderr or str(error)).strip()}")
                continue
        git(root, "worktree", "prune", check=False)
        removed.append(f"worktree {path} ({name})")
    checked_out = {t["branch"] for t in worktrees(root) if t["branch"]}
    for line in git(root, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads").stdout.splitlines():
        name, commit = line.rsplit(" ", 1)
        if name == branch or name in checked_out or not merged(root, commit, tip):
            continue
        if git(root, "branch", "-d", name, check=False).returncode == 0:
            removed.append(f"branch {name}")
        else:
            git(root, "branch", "-D", name, check=False)  # merged into the remote's default branch, so nothing is lost
            removed.append(f"branch {name}")
    registered = {os.path.normcase(os.path.abspath(t["path"])) for t in worktrees(root)}
    for folder in sorted(root.parent.glob(root.name + "-*")):
        if not folder.is_dir() or is_link(folder) or os.path.normcase(os.path.abspath(folder)) in registered:
            continue
        if only_links(folder):
            unlink_links(folder, depth=99)
            remove_tree(folder)
            removed.append(f"stray folder {folder}")
        else:
            left.append(f"folder {folder} is not a worktree of this repository and holds files: look at it and remove "
                        f"it if it is a leftover")
    return removed, left


def main():
    try:
        hook = json.load(sys.stdin)
        stop = hook.get("hook_event_name") == "Stop" or "tool_name" not in hook
        if not stop and "gh pr merge" not in str((hook.get("tool_input") or {}).get("command", "")):
            return 0
        root = repo_root(hook.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR") or ".")
        removed, left = sweep(root)
    except Exception:  # it tidies up; it never blocks work by breaking
        return 0
    said = []
    if removed:
        said.append("Cleared after the merge: " + "; ".join(removed) + ".")
    if left:
        said.append("Still to clear by hand: " + "; ".join(left) + ".")
    if left or (removed and not stop):
        print(json.dumps({"decision": "block", "reason": " ".join(said)}))
    elif removed:
        print(json.dumps({"systemMessage": said[0]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
