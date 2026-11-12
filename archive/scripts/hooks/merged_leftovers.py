# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code hook: clear away what a merge leaves behind, at once, and refuse to end a turn while any of it is left.

Runs after a Bash call that merged a pull request (`gh pr merge`) and on every Stop. It fetches the remote's default
branch, then, for the repository it lives in only:

1. removes each registered worktree, in the repository or beside it (a sibling folder named `<repo>-*`), whose
   commit was merged into the default branch and that holds nothing uncommitted. Merged means the commit is in the
   default branch but not on its own line of first parents: this repository merges with merge commits, so a merged
   branch arrives as a second parent, while a fresh branch or a detached checkout made from the default branch sits
   on its first-parent line and stays however far the branch moves on. A directory junction or link at its top two
   levels (app/node_modules points at a shared install) is unlinked first, so removing the worktree never reaches
   through it. The main checkout, a worktree on the default branch and a locked worktree are never touched;
2. deletes local branches merged into the default branch, the same way, never one checked out;
3. removes sibling `<repo>-*` folders that are not worktrees and hold nothing but junctions and empty folders
   (what a worktree leaves when its junction stopped `git worktree remove`).

Work git doesn't have keeps a worktree: uncommitted changes, untracked files and ignored files too, except links,
build output (any target/, node_modules or __pycache__, and app/dist/) and temp/, the builder's scratch. A checkout whose temp/
holds live data (Capsuleer-merge, owner's store) must be locked (`git worktree lock`), and a locked worktree is never
touched. A worktree is first renamed aside; Windows refuses that while a process works inside it or holds a file in
it open (a test run, a store copy), so such a worktree is left whole. What it can't remove safely - a merged worktree
holding work or held by a process, a stray folder with files in it, a removal that failed - it names, and on Stop it
blocks the turn once until that is dealt with; a locked worktree it only names. A failure of its own (no git, unreadable input) lets work go on.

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
# Variables that point git at another repository (a git hook sets them); git must find the repository from cwd.
LOCATING = {"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
            "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX"}
# No credential prompt or window, ever: a fetch that needs one fails and the sweep carries on with what it has.
ENV = {**{k: v for k, v in os.environ.items() if k not in LOCATING}, "GIT_TERMINAL_PROMPT": "0",
       "GCM_INTERACTIVE": "never"}


def git(root, *args, check=True):
    return subprocess.run(["git", *args], cwd=root, env=ENV, capture_output=True, text=True, encoding="utf-8",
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
    """Registered worktrees, the main checkout first: path, head, branch and whether it is locked."""
    found, entry = [], None
    for line in git(root, "worktree", "list", "--porcelain").stdout.splitlines() + [""]:
        if line.startswith("worktree "):
            entry = {"path": Path(line[9:]), "head": None, "branch": None, "locked": False}
        elif entry and (line == "locked" or line.startswith("locked ")):
            entry["locked"] = True
        elif entry and line.startswith("HEAD "):
            entry["head"] = line[5:]
        elif entry and line.startswith("branch "):
            entry["branch"] = line[7:].removeprefix("refs/heads/")
        elif not line and entry:
            found.append(entry)
            entry = None
    return found


def mainline(root, tip):
    """The default branch's own commits: its line of first parents from the tip."""
    return set(git(root, "rev-list", "--first-parent", tip).stdout.split())


def merged(root, commit, tip, line):
    """True when commit came into the default branch through a merge: an ancestor of the tip, off its first-parent
    line (a commit on that line is the default branch itself, where a fresh branch or detached checkout starts)."""
    return commit not in line and git(root, "merge-base", "--is-ancestor", commit, tip, check=False).returncode == 0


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


def regenerable(relative):
    """True for an ignored path a build or the builder's scratch makes again: temp/, app/dist/, and any target
    (cargo's), node_modules, __pycache__ or .pytest_cache."""
    parts = relative.split("/")
    return parts[0] == "temp" or parts[:2] == ["app", "dist"] or \
        any(part in {"target", "node_modules", "__pycache__", ".pytest_cache"} for part in parts)


def uncommitted(tree):
    """True when a worktree holds work git doesn't have - changes, untracked or ignored files - or git can't say. An
    untracked or ignored junction or link (a shared install) is none, and nor is ignored regenerable output."""
    status = git(tree, "status", "--porcelain", "--untracked-files=normal", "--ignored=matching", check=False)
    if status.returncode:
        return True
    for line in status.stdout.splitlines():
        relative = line[3:].strip().strip('"').rstrip("/")
        entry = tree / relative
        if line.startswith("!! ") and regenerable(relative):
            continue
        if not (line[:3] in {"?? ", "!! "} and (is_link(entry) or (entry.is_dir() and only_links(entry)))):
            return True
    return False


def remove_tree(path):
    def writable(func, target, _):
        os.chmod(target, stat.S_IWRITE)
        func(target)
    shutil.rmtree(path, onexc=writable)


def sweep(root):
    """Clear what's merged; return (removed, left, waiting) as lines a person can read: left needs the builder (work
    to keep or discard, a process to stop, a removal that failed), waiting is locked and stays until its lock is lifted."""
    git(root, "fetch", "-q", "origin", check=False)
    ref, branch = default_ref(root)
    tip = git(root, "rev-parse", ref).stdout.strip()
    own = mainline(root, tip)
    removed, left, waiting = [], [], []
    for aside in sorted(root.parent.glob(f".{root.name}-removing-*")):  # a merged worktree a removal left half done
        try:
            unlink_links(aside, depth=99)
            remove_tree(aside)
            removed.append(f"what was left of {aside}")
        except OSError as error:
            left.append(f"what is left of a merged worktree in {aside} could not be removed: {error}")
    candidates = [t for t in worktrees(root)[1:] if t["branch"] != branch and t["head"] and ours(root, t["path"])
                  and merged(root, t["head"], tip, own)]
    for tree in candidates:
        path, name = tree["path"], tree["branch"] or f"detached at {tree['head'][:8]}"
        if tree["locked"]:
            waiting.append(f"worktree {path} ({name}) is merged but locked")
            continue
        if path.exists():
            if uncommitted(path):
                left.append(f"worktree {path} ({name}) is merged but holds work git doesn't have (changes, untracked "
                            f"or ignored files outside temp/ and build output), or git can't read its status: keep "
                            f"or discard it, then remove the worktree")
                continue
            aside = root.parent / f".{root.name}-removing-{path.name}"
            if aside.exists():  # an earlier removal's leftover, named above, is in the way
                continue
            try:
                path.rename(aside)
            except OSError:
                left.append(f"worktree {path} ({name}) is merged but a process works in it or holds a file in it open: "
                            f"stop that process and the next run clears it")
                continue
            try:
                unlink_links(aside)
                remove_tree(aside)
            except OSError as error:
                left.append(f"worktree {path} ({name}) could not be removed; what is left is in {aside}: {error}")
                continue
        git(root, "worktree", "prune", check=False)
        removed.append(f"worktree {path} ({name})")
    checked_out = {t["branch"] for t in worktrees(root) if t["branch"]}
    for line in git(root, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads").stdout.splitlines():
        name, commit = line.rsplit(" ", 1)
        if name == branch or name in checked_out or not merged(root, commit, tip, own):
            continue
        # -D when -d refuses: the branch is merged into the remote's default branch, so nothing is lost.
        if git(root, "branch", "-d", name, check=False).returncode == 0 or \
                git(root, "branch", "-D", name, check=False).returncode == 0:
            removed.append(f"branch {name}")
        else:
            left.append(f"branch {name} is merged but git would not delete it")
    registered = {os.path.normcase(os.path.abspath(t["path"])) for t in worktrees(root)}
    for folder in sorted(root.parent.glob(root.name + "-*")):
        if not folder.is_dir() or is_link(folder) or os.path.normcase(os.path.abspath(folder)) in registered:
            continue
        if only_links(folder):
            try:
                unlink_links(folder, depth=99)
                remove_tree(folder)
                removed.append(f"stray folder {folder}")
            except OSError as error:
                left.append(f"stray folder {folder} could not be removed: {error}")
        else:
            left.append(f"folder {folder} is not a worktree of this repository and holds files: look at it and remove "
                        f"it if it is a leftover")
    return removed, left, waiting


def main():
    try:
        hook = json.load(sys.stdin)
        stop = hook.get("hook_event_name") == "Stop" or "tool_name" not in hook
        if not stop and "gh pr merge" not in str((hook.get("tool_input") or {}).get("command", "")):
            return 0
        root = repo_root(Path(__file__).resolve().parent)
        removed, left, waiting = sweep(root)
    except Exception:  # it tidies up; it never blocks work by breaking
        return 0
    said = []
    if removed:
        said.append("Cleared after the merge: " + "; ".join(removed) + ".")
    if left:
        said.append("Still to clear by hand: " + "; ".join(left) + ".")
    if waiting:
        said.append("Locked, so left alone: " + "; ".join(waiting) + ".")
    # A Stop blocks once; when the turn already continues from a Stop hook it only says so, so a leftover that needs
    # owner can never trap the session.
    if (left and not hook.get("stop_hook_active")) or (removed and not stop):
        print(json.dumps({"decision": "block", "reason": " ".join(said)}))
    elif said:
        print(json.dumps({"systemMessage": " ".join(said)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
