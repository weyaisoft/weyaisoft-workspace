# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Test-suite and codebase size over time from git, plus suite sizes named in changelog.yaml and flaky rows in
PRD/triage.md. Read-only git plumbing on the clone. Rerun: python -I records.py -> raw/records.json"""
import json, re, subprocess, os, pathlib, datetime as dt, sys
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from ukt import ukday, ukstr
from paths import REPO_ROOT, RAW
REPO = str(REPO_ROOT)
FLAGS = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

def git(*a):
    return subprocess.run(["git", "-C", REPO, *a], capture_output=True, text=True, encoding="utf-8",
                          errors="replace", creationflags=FLAGS).stdout

VENDOR = re.compile(r"^(fork/vendor|vendor|node_modules|app/node_modules)/|/node_modules/")
APP_TEST = re.compile(r"^app/.*\.test\.(ts|tsx|mjs|js)$")
RUST_TEST = re.compile(r"^(crates|fork/capsule-store)/.*/tests/.*\.rs$|^(crates|fork/capsule-store)/[^/]+/tests/.*\.rs$")
SRC = re.compile(r"\.(rs|ts|tsx|mjs|js|py)$")

def snapshot(sha):
    files = git("ls-tree", "-r", "-l", sha).splitlines()
    app_tests = rust_tests = py_tests = src_files = src_bytes = 0
    for ln in files:
        meta, path = ln.split("\t", 1)
        if VENDOR.search(path):
            continue
        size = meta.split()[3]
        if APP_TEST.search(path): app_tests += 1
        if RUST_TEST.search(path): rust_tests += 1
        if re.match(r"^scripts/tests/test_.*\.py$", path): py_tests += 1
        if SRC.search(path) and size.isdigit() and "/generated/" not in path:
            src_files += 1; src_bytes += int(size)
    rust_fns = 0
    for ln in git("grep", "-c", "#\[test\]", sha, "--", "crates", "fork/capsule-store").splitlines():
        rust_fns += int(ln.rsplit(":", 1)[1])
    js_cases = 0
    for ln in git("grep", "-c", "-E", r"^\s*(it|test)(\.each\([^)]*\))?\(", sha, "--", "app").splitlines():
        if "node_modules" not in ln: js_cases += int(ln.rsplit(":", 1)[1])
    return {"app_test_files": app_tests, "rust_test_files": rust_tests, "py_test_files": py_tests,
            "rust_test_fns": rust_fns, "app_test_cases_textual": js_cases, "src_files": src_files, "src_bytes": src_bytes}

def main():
    head = git("rev-parse", "origin/main").strip()
    log = [l.split(" ", 1) for l in git("log", "--first-parent", "--format=%H %cI", head).splitlines()]
    log.reverse()
    day = lambda c: dt.date.fromisoformat(ukday(dt.datetime.fromisoformat(c).timestamp()))
    first = day(log[0][1]); last = day(log[-1][1])
    snaps = []
    d = first
    while d <= last:
        sha = None
        for h, c in log:   # the last commit made on or before this UK day
            if ukday(dt.datetime.fromisoformat(c).timestamp()) <= d.isoformat(): sha = h
        if sha:
            snaps.append({"day": d.isoformat(), "sha": sha[:10], **snapshot(sha)})
        d += dt.timedelta(days=1)
    # suite sizes quoted in changelog verification
    text = pathlib.Path(REPO, "changelog.yaml").read_text(encoding="utf-8")
    quoted = []
    for m in re.finditer(r'- date: "(\d{4}-\d\d-\d\d)"\n\s+task_id: (\S+)(.*?)(?=\n  - date:|\Z)', text, re.S):
        day, tid, body = m.groups()
        for q in re.finditer(r"\((\d[\d,]*) files, (\d[\d,]*) tests|(\d[\d,]*) files? \((\d[\d,]*) tests\)|(\d[\d,]*) tests in (\d[\d,]*) files|cargo passed (\d+)", body):
            g = [x.replace(",", "") if x else None for x in q.groups()]
            files = g[0] or g[2] or g[5]; tests = g[1] or g[3] or g[4]
            quoted.append({"day": day, "task_id": tid, "files": int(files) if files else None,
                           "tests": int(tests) if tests else None, "cargo_passed": int(g[6]) if g[6] else None,
                           "text": q.group(0)})
    tri = pathlib.Path(REPO, "PRD/triage.md").read_text(encoding="utf-8").splitlines()
    flaky = [{"day": r.split("|")[1].strip()[:10], "row": r[:200]} for r in tri if r.startswith("|") and "flaky test" in r]
    entries = re.findall(r'- date: "(\d{4}-\d\d-\d\d)"\n\s+task_id: (\S+)', text)
    out = {"head": head, "snapshots": snaps, "changelog_suite_sizes": quoted, "flaky_rows": flaky,
           "changelog_entries_per_day": {d: sum(1 for x, _ in entries if x == d) for d in sorted({x for x, _ in entries})}}
    (RAW / "records.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    for s in snaps: print(s)
    for q in quoted: print(q["day"], q["task_id"], q["text"])
    print("flaky rows", len(flaky))

if __name__ == "__main__":
    main()
