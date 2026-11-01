#!/usr/bin/env python3
# trace: BRN-0005 REQ-0005 ARC-0005 IMP-0005
"""Report, and on request tidy, what a project leaves lying around: scratch in temp/, finished Git branches and
worktrees, Claude Code session scratch, and leftover or orphaned processes.

Usage:
  python scripts/housekeeping.py [--root PATH] [--stale-days N] [--json]          report only (the default)
  python scripts/housekeeping.py --apply temp,git,sessions,purge [...]            tidy the named categories
  python scripts/housekeeping.py claim temp/NAME (--until YYYY-MM-DD | --always) --reason TEXT
  python scripts/housekeeping.py stop PID [PID ...]                                stop our abandoned processes

Retention: temp/retention.json records, per top-level temp/ entry, why it is kept and until when (`claim` writes it).
An entry is protected (README.md, retention.json), claimed, expired (its claim ran out), referenced (a tracked
record or doc names it, so it is evidence to promote, never to remove), worktree (it holds a registered Git
worktree, which --apply git judges), stale (unclaimed and untouched for --stale-days, default 7) or fresh.
--apply temp removes only stale and expired entries.

Git: --apply git removes clean worktrees under temp/ whose branch is merged and whose temp/ entry is stale or
expired, prunes worktrees whose folder is gone, then deletes local branches already merged into the remote default
branch (never the current one, the default one or eval/* fixtures). Sessions: Claude Code keeps per-session scratch
(sub-agent transcripts, scratchpad) under %TEMP%/claude/<project>; --apply sessions removes session folders
untouched for --stale-days. Processes (Windows): lists interpreters and tools running from this repository, and
abandoned ones anywhere (a multiprocessing worker whose parent is dead, a bare interpreter on stdin whose launcher
is gone); detached services are only counted. Nothing is stopped automatically: a worker whose launcher died, or
an interpreter fed a script on stdin, may still be doing useful work. `stop PID` stops a process only when the
report lists it as this repository's and abandoned, so it is for after you have confirmed it is stuck.

Nothing is deleted on the spot: removals move to a dated quarantine folder outside the project, by default on the
project's own drive (<drive>/.housekeeping/<project>/YYYY-MM-DD, so a move is a rename), or --quarantine DIR, with
moved.jsonl saying where each came from. A move to another drive copies with Windows long-path support, and a copy
that fails is removed again, leaving the source as it was. --apply purge deletes quarantine folders older than
--purge-days (default 14). Standard library only; every child process starts hidden.
"""
import argparse
from datetime import date, datetime, timedelta, timezone
import errno
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows
RETENTION = "retention.json"
PROTECTED = {"README.md", RETENTION}
RECORDS = ("memory.yaml", "decisions.yaml", "patterns.yaml", "changelog.yaml", "README.md", "AGENTS.md", "CLAUDE.md")
RECORD_GLOBS = ("PRD/*.yaml", "PRD/*.md")
WATCHED = {"python.exe", "python3.exe", "pythonw.exe", "node.exe", "bash.exe", "git.exe", "codex.exe", "cmd.exe",
           "powershell.exe", "pwsh.exe", "llama-server.exe"}
CATEGORIES = ("temp", "git", "sessions", "purge")
MANIFEST = "moved.jsonl"


def run(args, cwd=None, check=False):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                          check=check, creationflags=HIDDEN)


def slug(root):
    return re.sub(r"[:\\/]", "-", str(Path(root).resolve()))


# ----------------------------------------------------------------------------- removal

def quarantine_base(root):
    """Where removals wait out their grace period: outside the project, and not in %TEMP%, which Windows may empty.
    It is at the top of the project's own drive (off Windows, its file system's mount point), so a move is a rename:
    a copy to another drive failed on 2026-10-30 on an npm cache's paths past 260 characters."""
    root = Path(root).resolve()
    if os.name == "nt":
        top = Path(root.anchor)
    else:
        top = root
        while top.parent != top and os.stat(top.parent).st_dev == os.stat(top).st_dev:
            top = top.parent
    return top / ".housekeeping" / slug(root)


def long_path(path):
    """path in the form Windows opens past 260 characters (\\\\?\\ prefixed); unchanged elsewhere."""
    path = os.path.abspath(path)
    if os.name != "nt" or path.startswith("\\\\?\\"):
        return path
    return "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path


def writable_retry(function, path, error):
    if os.path.islink(path):
        raise error[1]  # chmod must never change a link's target outside the tree being deleted
    os.chmod(path, stat.S_IMODE(os.stat(path).st_mode) | stat.S_IWUSR)
    function(path)


def writable_directory(path):
    mode = stat.S_IMODE(os.stat(path).st_mode)
    if mode & stat.S_IRWXU != stat.S_IRWXU:
        os.chmod(path, mode | stat.S_IRWXU)


def delete(path):
    """Delete a file, link or folder at a long_path() path."""
    if os.path.isdir(path) and not os.path.islink(path):
        # POSIX directory modes govern traversal and child removal. Enable both before descending; a retry on
        # the child alone cannot fix its parent. Windows only needs the read-only-attribute retry below, and
        # rmtree handles its junctions without a preliminary walk that might follow them.
        if os.name != "nt":
            writable_directory(path)
            for folder, directories, _ in os.walk(path):
                for name in directories:
                    child = os.path.join(folder, name)
                    if not os.path.islink(child):
                        writable_directory(child)
        shutil.rmtree(path, onerror=writable_retry)
    elif os.path.lexists(path):
        try:
            os.unlink(path)
        except PermissionError:
            writable_retry(os.unlink, path, sys.exc_info())


def copy_path(source, target):
    """Copy a file or tree through the same entry point, including every file inside a tree."""
    if os.path.isdir(source) and not os.path.islink(source):
        return shutil.copytree(source, target, symlinks=True, copy_function=copy_path)
    return shutil.copy2(source, target, follow_symlinks=False)


def relocate(path, target):
    """Rename path to target; across drives, copy it whole and then delete it. A copy that fails is removed again and
    the source is left as it was."""
    source, copy = long_path(path), long_path(target)
    try:
        os.rename(source, copy)
        return
    except OSError as exc:
        if exc.errno != errno.EXDEV:  # only another drive needs a copy; any other refusal is reported as it is
            raise OSError(f"could not quarantine {path}; it was left in place: {exc}") from exc
    try:
        copy_path(source, copy)
    except BaseException as exc:  # an interrupted copy is as partial as a failed one
        try:
            delete(copy)
            left = ""
        except OSError as cleanup:
            left = f"; its partial copy at {target} could not be removed: {cleanup}"
        if not isinstance(exc, OSError):
            raise
        raise OSError(f"could not copy {path} to {target}, so it was left in place{left}: {exc}") from exc
    try:
        delete(source)
    except OSError as exc:
        raise OSError(f"copied {path} whole to {target}, but could not delete all of {path}: {exc}") from exc


def remove(path, quarantine):
    """Move a file or folder into today's quarantine folder and log where it came from; never a delete."""
    path = Path(path)
    target_dir = Path(quarantine) / date.today().isoformat()
    os.makedirs(long_path(target_dir), exist_ok=True)
    target = target_dir / path.name
    n = 1
    while os.path.lexists(long_path(target)) or target.name == MANIFEST:
        target, n = target_dir / f"{path.name}.{n}", n + 1
    relocate(path, target)
    with open(long_path(target_dir / MANIFEST), "a", encoding="utf-8") as log:
        log.write(json.dumps({"from": str(path), "to": str(target), "at": datetime.now().isoformat(timespec="seconds")})
                  + "\n")
    return str(target)


def classify_quarantine(quarantine, purge_days=14, now=None):
    """Each dated quarantine folder, held until it is older than purge_days (by the date it was filled)."""
    quarantine = Path(quarantine)
    if not quarantine.is_dir():
        return []
    today = date.fromtimestamp(now or time.time())
    rows = []
    for folder in sorted(p for p in quarantine.iterdir() if p.is_dir()):
        try:
            age_days = (today - date.fromisoformat(folder.name)).days
        except ValueError:
            continue  # not one of ours
        status = "purgeable" if age_days > purge_days else "held"
        rows.append({"path": str(folder), "status": status, "bytes": size_of(folder), "age_days": age_days})
    return rows


# ----------------------------------------------------------------------------- temp/

def newest_mtime(path):
    path = Path(path)
    if path.is_file() or path.is_symlink():
        return path.lstat().st_mtime
    newest = path.stat().st_mtime
    for dirpath, dirnames, filenames in os.walk(path):
        for name in filenames + dirnames:
            try:
                newest = max(newest, os.lstat(os.path.join(dirpath, name)).st_mtime)
            except OSError:
                pass
    return newest


def size_of(path):
    path = Path(path)
    if path.is_file() or path.is_symlink():
        return path.lstat().st_size
    total = 0
    for dirpath, _, filenames in os.walk(path):
        for name in filenames:
            try:
                total += os.lstat(os.path.join(dirpath, name)).st_size
            except OSError:
                pass
    return total


def load_retention(temp):
    path = Path(temp) / RETENTION
    if not path.is_file():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    entries = data.get("entries", {})
    if not isinstance(entries, dict):
        raise SystemExit(f"{path}: 'entries' must be an object")
    return entries


def record_text(root):
    """The text of the tracked records and docs that may name a temp/ path as evidence."""
    root = Path(root)
    files = [root / name for name in RECORDS]
    for pattern in RECORD_GLOBS:
        files.extend(sorted(root.glob(pattern)))
    return "\n".join(f.read_text(encoding="utf-8", errors="replace") for f in files if f.is_file())


def temp_entry(root, path):
    """The top-level temp/ entry a path sits in (or is), or None when it is outside temp/."""
    try:
        return Path(path).resolve().relative_to((Path(root) / "temp").resolve()).parts[0]
    except (ValueError, IndexError):
        return None


def classify_temp(root, stale_days=7, now=None, worktrees=None):
    """One row per top-level temp/ entry. `retention` is what the entry's own claim, references and age say;
    `status` is the same except that an entry holding a registered Git worktree is left to --apply git."""
    root = Path(root)
    temp = root / "temp"
    if not temp.is_dir():
        return []
    now = now or time.time()
    claims = load_retention(temp)
    records = record_text(root)
    today = date.fromtimestamp(now)
    holding = {}
    for wt in list_worktrees(root)[1:] if worktrees is None else worktrees:
        name = temp_entry(root, wt["path"])
        if name:
            holding.setdefault(name, []).append(wt["path"])
    rows = []
    for entry in sorted(temp.iterdir(), key=lambda p: p.name.lower()):
        name = entry.name
        age_days = (now - newest_mtime(entry)) / 86400
        claim = claims.get(name)
        referenced = re.search(r"temp/" + re.escape(name) + r"(?![\w.-])", records) is not None
        if name in PROTECTED:
            status, why = "protected", "housekeeping file"
        elif claim and claim.get("keep") == "always":
            status, why = "claimed", claim.get("reason", "")
        elif claim and claim.get("until") and date.fromisoformat(claim["until"]) >= today:
            status, why = "claimed", f"until {claim['until']}: {claim.get('reason', '')}"
        elif referenced:
            status, why = "referenced", "named in a tracked record: claim it, or move what the record needs somewhere durable"
        elif claim and claim.get("until"):
            status, why = "expired", f"claim ran out {claim['until']}: {claim.get('reason', '')}"
        elif age_days > stale_days:
            status, why = "stale", f"unclaimed and untouched for {age_days:.0f} days"
        else:
            status, why = "fresh", f"unclaimed, touched {age_days:.1f} days ago"
        row = {"name": f"temp/{name}", "path": str(entry), "status": status, "retention": status, "reason": why,
               "bytes": size_of(entry), "age_days": round(age_days, 1)}
        if name in holding and status in ("stale", "expired", "fresh"):
            row["status"] = "worktree"
            row["reason"] = f"{status}, but holds Git worktree {', '.join(holding[name])}: --apply git decides"
        rows.append(row)
    return rows


def claim(root, target, until=None, always=False, reason=""):
    root = Path(root)
    name = Path(target).as_posix().split("temp/", 1)[-1].split("/", 1)[0]
    temp = root / "temp"
    if not name or not (temp / name).exists():
        raise SystemExit(f"temp/{name} does not exist")
    if not reason:
        raise SystemExit("a claim needs --reason")
    if always == bool(until):
        raise SystemExit("give exactly one of --until YYYY-MM-DD or --always")
    if until:
        date.fromisoformat(until)
    entries = load_retention(temp)
    entries[name] = {"keep": "always", "reason": reason} if always else {"until": until, "reason": reason}
    (temp / RETENTION).write_text(json.dumps({"entries": dict(sorted(entries.items()))}, indent=2) + "\n",
                                  encoding="utf-8")
    return entries[name]


# ----------------------------------------------------------------------------- git

def default_branch(root):
    head = run(["git", "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], cwd=root).stdout.strip()
    if head:
        return head.removeprefix("refs/remotes/"), head.rsplit("/", 1)[-1]
    for name in ("main", "master"):
        if run(["git", "rev-parse", "--verify", "--quiet", f"refs/remotes/origin/{name}"], cwd=root).returncode == 0:
            return f"origin/{name}", name
        if run(["git", "rev-parse", "--verify", "--quiet", f"refs/heads/{name}"], cwd=root).returncode == 0:
            return name, name
    return None, None


def list_worktrees(root):
    """Registered worktrees from `git worktree list --porcelain`; the first is the main checkout."""
    worktrees, entry = [], {}
    for line in run(["git", "worktree", "list", "--porcelain"], cwd=root).stdout.splitlines() + [""]:
        if not line:
            if entry:
                worktrees.append(entry)
            entry = {}
        elif line.startswith("worktree "):
            entry = {"path": line[9:], "head": None, "branch": None, "prunable": False}
        elif line.startswith("HEAD "):
            entry["head"] = line[5:]
        elif line.startswith("branch "):
            entry["branch"] = line[7:].removeprefix("refs/heads/")
        elif line.startswith("prunable"):
            entry["prunable"] = True
    return worktrees


def dirty(path):
    """True when a worktree holds anything uncommitted, untracked files included whatever status.showUntrackedFiles
    says, or when Git can't tell: unknown counts as dirty."""
    result = run(["git", "status", "--porcelain", "--untracked-files=all"], cwd=path)
    return result.returncode != 0 or bool(result.stdout.strip())


def classify_git(root, temp_rows=None, worktrees=None):
    """Branches and worktrees. A worktree is removable only when it is clean, its branch is merged, and the temp/
    entry it sits in is stale or expired by its own retention (so a claimed or referenced folder keeps it)."""
    root = Path(root)
    if run(["git", "rev-parse", "--git-dir"], cwd=root).returncode:
        return {"branches": [], "worktrees": []}
    retention = {r["name"]: r["retention"] for r in (classify_temp(root) if temp_rows is None else temp_rows)}
    base, default = default_branch(root)
    current = run(["git", "branch", "--show-current"], cwd=root).stdout.strip()
    merged = set()
    if base:
        merged = {b.strip("*+ ").strip() for b in run(["git", "branch", "--merged", base], cwd=root).stdout.splitlines()}
    branches = []
    for line in run(["git", "for-each-ref", "--format=%(refname:short)\t%(upstream:track)", "refs/heads"],
                    cwd=root).stdout.splitlines():
        name, _, track = line.partition("\t")
        if name in (current, default):
            status, why = "keep", "current branch" if name == current else "default branch"
        elif name.startswith("eval/"):
            status, why = "keep", "skill test fixture (templates/fixtures/skill-evals.bundle)"
        elif name in merged:
            status, why = "merged", f"already in {base}"
        elif "[gone]" in track:
            status, why = "gone", "its remote branch was deleted but it holds commits not in the default branch"
        else:
            status, why = "keep", "has work not in the default branch"
        branches.append({"name": name, "status": status, "reason": why})
    rows = []
    for wt in (list_worktrees(root) if worktrees is None else worktrees)[1:]:  # the first is the main checkout
        path = Path(wt["path"])
        entry = temp_entry(root, path)
        held = retention.get(f"temp/{entry}") if entry else None
        if wt["prunable"] or not path.exists():
            status, why = "prunable", "its folder is gone"
        elif entry is None:
            status, why = "keep", "outside temp/"
        elif held not in ("stale", "expired"):
            status, why = "keep", f"temp/{entry} is {held}"
        elif dirty(path):
            status, why = "keep", "holds uncommitted or untracked changes, or its status couldn't be read"
        elif not base or not wt["head"] or run(["git", "merge-base", "--is-ancestor", wt["head"], base],
                                               cwd=root).returncode:
            # Judge the commit checked out, not the branch name: a detached HEAD has no branch to check.
            held_by = f"branch {wt['branch']}" if wt["branch"] else "its detached HEAD"
            status, why = "keep", f"{held_by} holds work not in the default branch"
        else:
            status, why = "removable", f"clean, nothing unmerged, and temp/{entry} is {held}"
        rows.append({"path": wt["path"], "branch": wt["branch"], "status": status, "reason": why})
    # Moving a folder moves every worktree inside it, so a worktree that holds a kept one is kept too.
    for row in rows:
        if row["status"] == "removable":
            inside = [other["path"] for other in rows if other is not row and other["status"] == "keep"
                      and Path(row["path"]).resolve() in Path(other["path"]).resolve().parents]
            if inside:
                row["status"], row["reason"] = "keep", f"holds kept worktree {', '.join(inside)}"
    return {"branches": branches, "worktrees": rows, "base": base}


# ----------------------------------------------------------------------------- Claude Code session scratch

def session_base(root, temp_dir=None):
    return Path(temp_dir or tempfile.gettempdir()) / "claude" / slug(root)


def classify_sessions(root, stale_days=7, now=None, temp_dir=None):
    base = session_base(root, temp_dir)
    if not base.is_dir():
        return []
    now = now or time.time()
    rows = []
    for session in sorted(p for p in base.iterdir() if p.is_dir()):
        age_days = (now - newest_mtime(session)) / 86400
        status = "stale" if age_days > stale_days else "active"
        rows.append({"path": str(session), "status": status, "bytes": size_of(session), "age_days": round(age_days, 1)})
    return rows


# ----------------------------------------------------------------------------- processes

def parse_cim_date(value):
    """CIM dates arrive as '/Date(1793000000000)/' from Windows PowerShell's JSON, or ISO text from PowerShell 7."""
    if not value:
        return None
    m = re.search(r"Date\((\d+)", str(value))
    if m:
        return datetime.fromtimestamp(int(m.group(1)) / 1000, tz=timezone.utc)
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        return None


def list_processes():
    if os.name != "nt":
        return None
    script = ("Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CreationDate,CommandLine "
              "| ConvertTo-Json -Compress")
    out = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]).stdout
    data = json.loads(out) if out.strip() else []
    return data if isinstance(data, list) else [data]


def owner_of(command_line):
    """The project folder a command line names (D:/Projects/X or E:/Projects/X), if any."""
    m = re.search(r"[A-Za-z]:[\\/]+Projects[\\/]+([^\\/\s\"']+)", command_line or "")
    return m.group(1) if m else None


SPAWNED = re.compile(r"spawn_main\(parent_pid=(\d+)")
STDIN_STUB = re.compile(r"python3?(?:\.exe)?\"?\s+-\s*$", re.I)


def abandoned(cmd, orphan, alive):
    """Why a process can't do anything useful any more, or None: a multiprocessing worker whose named parent is
    dead, or a bare interpreter reading a stdin nobody writes to (its launcher is gone)."""
    m = SPAWNED.search(cmd)
    if m and int(m.group(1)) not in alive:
        return "a multiprocessing worker whose parent process is gone"
    if orphan and STDIN_STUB.search(cmd.strip()):
        return "a bare interpreter on stdin with its launcher gone; it may still be running a piped script"
    return None


def windows_forms(path):
    """A path as it may appear in a Windows command line, with either slash; process listing is Windows-only."""
    # From the string: before Python 3.12, a POSIX path object loses its root in the conversion (D:Projects).
    win = PureWindowsPath(str(Path(path).resolve()) if os.name == "nt" else str(path))
    return {str(win).lower(), win.as_posix().lower()}


def path_pattern(forms):
    """Matches any of the path forms as a whole path, so D:/Projects/Capsuleer-Other doesn't count as ours."""
    alternatives = "|".join(re.escape(form) for form in sorted(forms, key=len, reverse=True))
    return re.compile(rf"(?<![\w.-])(?:{alternatives})(?=$|[\\/\"'\s])", re.I)


def classify_processes(processes, root, session_dir=None, skip=()):
    """Watched processes that run from this repository or look abandoned, plus a count of detached services.

    An orphan (parent gone) is often a deliberately detached service, so it only counts as abandoned when its
    command line shows it can't do anything useful (see abandoned()). Detached services are counted per owner.
    """
    root_forms = windows_forms(root)
    if session_dir:
        root_forms |= windows_forms(session_dir)
    ours_at = path_pattern(root_forms)
    alive = {p.get("ProcessId") for p in processes}
    rows, detached = [], {}
    for p in processes:
        name = (p.get("Name") or "").lower()
        if name not in WATCHED or p.get("ProcessId") in skip:
            continue
        cmd = p.get("CommandLine") or ""
        ours = ours_at.search(cmd) is not None
        orphan = p.get("ParentProcessId") not in alive
        why = abandoned(cmd, orphan, alive)
        owner = Path(root).name if ours else (owner_of(cmd) or "unknown")
        if why is None and not ours:
            if orphan:
                detached[owner] = detached.get(owner, 0) + 1
            continue
        started = parse_cim_date(p.get("CreationDate"))
        status = "abandoned" if why else "running"
        rows.append({"pid": p.get("ProcessId"), "name": p.get("Name"), "ours": ours, "orphan": orphan,
                     "owner": owner, "started": started.isoformat() if started else None, "command": cmd[:160],
                     "status": status, "reason": why or "running from this repository"})
    return rows, detached


def stop(pid):
    return run(["taskkill", "/PID", str(pid), "/T", "/F"]).returncode == 0


def stop_checked(root, pids, processes=None):
    """Stop the given processes, but only if every one is listed as this repository's and abandoned right now.
    Whether it is actually stuck is the caller's judgement; this only refuses anything that isn't ours to stop."""
    listed = list_processes() if processes is None else processes
    if listed is None:
        raise SystemExit("stop: processes can only be checked on Windows")
    rows, _ = classify_processes(listed, root, session_base(root), skip={os.getpid(), os.getppid()})
    eligible = {r["pid"]: r for r in rows if r["ours"] and r["status"] == "abandoned"}
    refused = [pid for pid in pids if pid not in eligible]
    if refused:
        raise SystemExit(f"stop: refused {', '.join(map(str, refused))}: not listed as this repository's abandoned "
                         "processes (run the report to see why)")
    return [f"processes: {'stopped' if stop(pid) else 'could not stop'} pid {pid} {eligible[pid]['name']} "
            f"({eligible[pid]['reason']})" for pid in pids]


# ----------------------------------------------------------------------------- report and apply

def human(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024


def gather(root, stale_days, temp_dir=None, processes=True, quarantine=None, purge_days=14):
    is_repo = run(["git", "rev-parse", "--git-dir"], cwd=root).returncode == 0
    worktrees = list_worktrees(root) if is_repo else []
    temp_rows = classify_temp(root, stale_days, worktrees=worktrees[1:])
    report = {"temp": temp_rows, "git": classify_git(root, temp_rows, worktrees),
              "sessions": classify_sessions(root, stale_days, temp_dir=temp_dir),
              "quarantine": classify_quarantine(quarantine or quarantine_base(root), purge_days)}
    listed = list_processes() if processes else None
    if listed is None:
        report["processes"], report["detached"] = None, {}
    else:
        me = {os.getpid(), os.getppid()}
        report["processes"], report["detached"] = classify_processes(listed, root, session_base(root, temp_dir), me)
    return report


def print_report(report):
    print("temp/")
    for r in report["temp"]:
        print(f"  {r['status']:<10} {human(r['bytes']):>9}  {r['age_days']:>6.1f}d  {r['name']}  ({r['reason']})")
    git = report["git"]
    print(f"git (default {git.get('base') or 'unknown'})")
    for b in git["branches"]:
        if b["status"] != "keep":
            print(f"  {b['status']:<10} branch {b['name']}  ({b['reason']})")
    for w in git["worktrees"]:
        print(f"  {w['status']:<10} worktree {w['path']}  ({w['reason']})")
    print("Claude Code session scratch")
    for s in report["sessions"]:
        print(f"  {s['status']:<10} {human(s['bytes']):>9}  {s['age_days']:>6.1f}d  {s['path']}")
    print("quarantine (removals wait here before --apply purge deletes them)")
    for q in report.get("quarantine", []):
        print(f"  {q['status']:<10} {human(q['bytes']):>9}  {q['age_days']:>6}d  {q['path']}")
    print("processes")
    if report["processes"] is None:
        print("  not checked (Windows only)")
    else:
        for p in report["processes"]:
            kind = "ours" if p["ours"] else f"owner {p['owner']}"
            print(f"  {p['status']:<10} pid {p['pid']} {p['name']} ({kind}, {p['reason']}) started {p['started']}: "
                  f"{p['command']}")
        if report["detached"]:
            listed = ", ".join(f"{owner} {n}" for owner, n in sorted(report["detached"].items()))
            print(f"  detached services left alone: {listed}")


def apply(root, report, categories, quarantine=None):
    root = Path(root)
    quarantine = Path(quarantine or quarantine_base(root))
    done = []
    if "temp" in categories:
        for r in report["temp"]:
            if r["status"] in ("stale", "expired"):
                done.append(f"temp: {r['name']} -> {remove(r['path'], quarantine)}")
    if "git" in categories:
        # Worktrees first: Git won't delete a branch a worktree still has checked out. The folder is quarantined
        # rather than passed to `git worktree remove`, which would delete its ignored files outright.
        for w in report["git"]["worktrees"]:
            if w["status"] == "removable" and Path(w["path"]).exists():  # gone: it moved inside a removed parent
                done.append(f"git: worktree {w['path']} -> {remove(w['path'], quarantine)}")
        run(["git", "worktree", "prune"], cwd=root)
        done.append("git: pruned worktrees whose folders are gone")
        for b in report["git"]["branches"]:
            if b["status"] == "merged":
                ok = run(["git", "branch", "-d", b["name"]], cwd=root).returncode == 0
                done.append(f"git: deleted merged branch {b['name']}" if ok else f"git: could not delete {b['name']}")
    if "purge" in categories:
        for q in report.get("quarantine", []):
            if q["status"] == "purgeable":
                shutil.rmtree(q["path"])
                done.append(f"purge: deleted {q['path']} ({human(q['bytes'])}, quarantined {q['age_days']} days ago)")
    if "sessions" in categories:
        for s in report["sessions"]:
            if s["status"] == "stale":
                done.append(f"sessions: {s['path']} -> {remove(s['path'], quarantine)}")
    return done


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=Path(__file__).resolve().parents[1], type=Path)
    sub = parser.add_subparsers(dest="command")
    c = sub.add_parser("claim", help="record why a temp/ entry is kept")
    c.add_argument("target")
    c.add_argument("--until")
    c.add_argument("--always", action="store_true")
    c.add_argument("--reason", default="")
    k = sub.add_parser("stop", help="stop processes the report lists as this repository's and abandoned")
    k.add_argument("pids", nargs="+", type=int)
    parser.add_argument("--stale-days", type=float, default=7)
    parser.add_argument("--apply", default="", help=f"comma-separated categories to tidy: {', '.join(CATEGORIES)}")
    parser.add_argument("--quarantine", type=Path, help="quarantine folder (default <the project's drive>/.housekeeping/<project>, so a move is a rename)")
    parser.add_argument("--purge-days", type=float, default=14, help="days a removal waits in quarantine before purge")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "claim":
        print(json.dumps(claim(args.root, args.target, args.until, args.always, args.reason)))
        return 0
    if args.command == "stop":
        for line in stop_checked(args.root, args.pids):
            print(line)
        return 0
    categories = {c.strip() for c in args.apply.split(",") if c.strip()}
    unknown = categories - set(CATEGORIES)
    if unknown:
        parser.error(f"unknown --apply categories: {', '.join(sorted(unknown))}")
    report = gather(args.root, args.stale_days, quarantine=args.quarantine, purge_days=args.purge_days)
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print_report(report)
    if categories:
        try:
            done = apply(args.root, report, categories, args.quarantine)
        except OSError as exc:  # moves before it are in moved.jsonl
            print(f"housekeeping: {exc}", file=sys.stderr)
            return 1
        for line in done:
            print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
