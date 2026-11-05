# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Check a draft ticket before the lead opens it: what it lands (features first), generated files, size, linked items,
what a check-only seat writes,
outside references, host work, unmerged dependencies, the image's producer and in-flight seat branches."""
import argparse
import fnmatch
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
GENERATED = [
    {"step": "Check the generated Rust and TypeScript types are current",
     "inputs": ["capsuleer-schemas/schemas/**"],
     "outputs": ["crates/capsule-types/src/generated.rs", "crates/capsule-types/ts/capsuleer-types.ts"]},
    {"step": "Check the capability matrix is current",
     "inputs": ["capsuleer-schemas/examples/**", "capsuleer-schemas/catalogue/**"],
     "outputs": ["capsuleer-schemas/matrix/report.json"]},
    {"step": "Check the CAS manual is current", "inputs": ["packages/cas/frame/**"],
     "outputs": ["packages/cas/manual.md"]},
    {"step": "Check the demo image is current",
     "inputs": ["capsuleer-schemas/examples/**", "capsuleer-schemas/catalogue/**",
                "crates/capsule-compiler/src/emit.rs", "packages/cas/**"],
     "outputs": ["app/demo-image.json"]},
    {"step": "Check the CAS image is current",
     "inputs": ["crates/capsule-compiler/src/emit.rs", "packages/cas/**"],
     "outputs": ["app/cas-image.json"]},
]
ID = re.compile(r"\b(?:BRN|REQ|ARC|IMP|TST)-\d+\b")
SECTION = re.compile(r"(?im)^\s*(?:#+\s*)?(Goal|Advances|Critical|Planning IDs|Done when|Scope|Tests|Traceability|Output|Builds on|Shapes"
                     r"|Probe)\s*:\s*")
PATH = re.compile(r"[\w.-]+(?:/[\w.*?+-]+)+/?")
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# Whole words, so a change ticket "checked by both checkers" isn't taken for a check-only one.
CHECK_ONLY = re.compile(r"Records:|\b(?:audit|check|verify|probe|measure)\b", re.I)
OUTSIDE = re.compile(r"\b(see|per|in) (the )?(mail|thread|lobby)\b|\bmessage #?\d+|\bLobby #?\d+|\btemp/", re.I)
HOST = re.compile(r"linux-host|booked|booking|Fork host|live probe", re.I)
MEASUREMENT = re.compile(r"measure|median|best of two|peak", re.I)
IMAGE_CONSUMERS = ("crates/capsule-runtime/", "app/src/")
# A schema change and the app behaviour that reads it are two seat turns (2248, 2250 and 2259 bundled both).
SCHEMA_LAYER = ("capsuleer-schemas/catalogue/", "capsuleer-schemas/schemas/", "crates/capsule-compiler/")
APP_LAYER = ("app/src/",)
MAX_DONE_LINES = 5
IMAGE_PRODUCER = ("crates/capsule-compiler/src/emit.rs", "capsuleer-schemas/schemas/app-image.schema.json")
# Every ticket maps its files here, so sharing it says nothing about overlapping work.
SHARED = {"PRD/traceability.yaml"}


def validator_impact(item):
    result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/validate_traceability.py"),
                             "--impact", item], cwd=ROOT, capture_output=True, text=True,
                            creationflags=HIDDEN)
    if result.returncode:
        raise ValueError(f"Impact check for {item} failed: {result.stderr.strip()}")
    return json.loads(result.stdout)["items"]


def run_git(*args):
    result = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
                            errors="replace", creationflags=HIDDEN)
    if result.returncode:
        raise ValueError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout


def matches(path, pattern):
    return fnmatch.fnmatchcase(path, pattern) or fnmatch.fnmatchcase(pattern, path) or (
        path.endswith("/**") and pattern.startswith(path[:-2])) or (
        path.endswith("/") and pattern.startswith(path)) or (
        pattern.endswith("/") and path.startswith(pattern))


def sections_of(text):
    sections = list(SECTION.finditer(text))
    return {match.group(1).lower(): text[match.end():sections[i + 1].start() if i + 1 < len(sections) else len(text)]
            for i, match in enumerate(sections)}


def check(text, impact=None, git=None, load_probe=None):
    title = next((line.strip().lstrip("#").strip() for line in text.splitlines() if line.strip()), "")
    values = sections_of(text)
    for name in ("goal", "planning ids", "done when", "scope"):
        if name not in values or not values[name].strip():
            raise ValueError(f"Missing or empty {name.title()} section")
    scope, *rest = re.split(r"\bout of scope\s*:", values["scope"], maxsplit=1, flags=re.I)
    excluded = rest[0] if rest else ""
    paths = [p.rstrip(".") for p in PATH.findall(scope)]
    paths = [p.rstrip("/") + "/" if (ROOT / p).is_dir() else p for p in paths]
    findings = []
    # Features first (AGENTS.md, top): a ticket advances one requirement's acceptance, or fixes something critical.
    findings.extend(priority(title, values))
    missing = set()
    for row in GENERATED:
        if any(matches(path, pattern) for path in paths for pattern in row["inputs"]):
            missing.update(output for output in row["outputs"] if not any(matches(output, p) for p in paths))
    for output in sorted(missing):
        findings.append({"kind": "stale", "message": f"Scope is missing generated file {output}"})
    ids = set(ID.findall(values["planning ids"]))
    targets = sorted(item for item in ids if item.startswith(("IMP-", "TST-")))
    if (title.startswith("Records:") or re.search(r"\baudit\b", title, re.I)) and len(targets) > 2:
        findings.append({"kind": "size", "message": "Records audit has more than two IMP/TST items; split it for one turn"})
    if sum(bool(MEASUREMENT.search(line)) for line in values["done when"].splitlines()) > 1:
        findings.append({"kind": "size", "message": "more than one measurement in one ticket; split it"})
    # Other open tickets' files, named in Scope so the seat leaves them alone, aren't this ticket's work.
    own = PATH.findall(re.sub(r"\bTickets? \d[^.]*\.", "", scope))
    # A feature slice runs end to end, from the schema and capsule data through the engine (owner, 2026-11-04);
    # the split rule stays for everything else.
    if (not values.get("advances", "").strip() and any(p.startswith(SCHEMA_LAYER) for p in own)
            and any(p.startswith(APP_LAYER) for p in own)):
        findings.append({"kind": "size", "message": "Scope spans the schema set and the app; split it for one turn:"
                         " the schema change first, then an app ticket that builds on it"})
    if len(re.findall(r"(?m)^\s*\d+\.\s", values["done when"])) > MAX_DONE_LINES:
        findings.append({"kind": "size", "message": f"more than {MAX_DONE_LINES} done lines; split it for one turn"})
    impact = impact or validator_impact
    linked = set()
    for item in targets:
        linked.update(impact(item))
    # Check each sentence as a whole so a transition applies to every ID it names.
    for sentence in re.split(r"[\n;]|(?<=\.)\s+", values["done when"]):
        transition = re.search(r"\b(?:implemented|verified|retired|revision|evidence|history)\b", sentence, re.I)
        preserved = re.search(r"\b(?:unchanged|remains|stays|leave|keep)\b", sentence, re.I)
        if transition and not preserved:
            for item in sorted(item for item in set(ID.findall(sentence)) & linked - ids
                               if item.startswith(("IMP-", "TST-"))):
                findings.append({"kind": "linked", "message": f"Planning IDs missing linked item {item} changed in Done when"})
    output = [p.removeprefix("./") for p in PATH.findall(values.get("output", ""))]
    if CHECK_ONLY.search(title) and (not output or any(p.startswith("temp/") for p in output)):
        findings.append({"kind": "output",
                         "message": "name a tracked file the seat writes (pattern check_only_ticket_writes_a_file)"})
    for name in ("goal", "done when", "tests"):
        if match := OUTSIDE.search(values.get(name, "")):
            findings.append({"kind": "outside", "message": f"{name.capitalize()} points to \"{match.group(0)}\": "
                             "stages see only the ticket; paste what it needs into the ticket"})
    for name in ("done when", "tests"):
        if match := HOST.search(values.get(name, "")):
            findings.append({"kind": "host", "message": f"{name.capitalize()} needs \"{match.group(0)}\": host measurements"
                             " are the lead's (memory.yaml interchat.seat_network); move them to sign-off or mark them"
                             " report-only"})
    if (any(p.startswith(IMAGE_CONSUMERS) for p in paths) and re.search(r"image", values["done when"], re.I)
            and not all(any(matches(producer, p) for p in paths) for producer in IMAGE_PRODUCER)
            and not re.search(r"\bemit", excluded, re.I)):
        findings.append({"kind": "consumer", "message": "the image's producer is out of scope"})
    findings.extend(check_branches(text, values.get("builds on", ""), paths, git or run_git))
    findings.extend(check_probe(values, git or run_git, load_probe or read_probe, check_only=bool(
        CHECK_ONLY.search(title) and output and not any(p.startswith("temp/") for p in output))))
    return findings


PROBE = re.compile(r"^\s*([0-9a-f]{7,40})\s+(temp/probes/[\w.-]+\.json)\b")


def read_probe(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def check_probe(values, git, load_probe, check_only=False):
    """A brief written from memory cost about 4 h 15 min of seat time on 2026-11-05 (pattern probe_the_brief_on_main).
    The lead spikes the change on main and records it with scripts/probe_brief.py; every file the spike touched or
    broke must be named in Scope or Out of scope, and the probe must still describe main."""
    probe = values.get("probe", "").strip()
    if check_only and probe.lower().startswith("none"):
        return []
    if not probe:
        return [{"kind": "probe", "message": "no Probe line: spike the change on a branch from origin/main, run"
                 " scripts/probe_brief.py NAME on it, and add its printed line (Probe: <commit> temp/probes/NAME.json)"}]
    match = PROBE.match(probe)
    if not match:
        return [{"kind": "probe", "message": "Probe must read: <commit> temp/probes/NAME.json, as probe_brief.py prints it"}]
    sha, path = match.groups()
    try:
        record = load_probe(path)
    except (OSError, ValueError) as exc:
        return [{"kind": "probe", "message": f"can't read the probe record {path}: {exc}"}]
    findings = []
    if not str(record.get("commit", "")).startswith(sha):
        findings.append({"kind": "probe", "message": f"{path} records commit {str(record.get('commit'))[:12]}, not {sha}"})
    base = str(record.get("base", ""))
    try:
        git("merge-base", "--is-ancestor", base, "origin/main")
        moved = set(git("diff", "--name-only", base, "origin/main").split()) & set(record.get("touched", []))
        for name in sorted(moved - SHARED):
            findings.append({"kind": "probe", "message": f"main has changed {name} since the probe; re-probe"})
    except ValueError:
        findings.append({"kind": "probe", "message": f"the probe's base {base[:12]} isn't on origin/main; re-probe"})
    scope = values.get("scope", "")
    # A one-level folder ("app/") names everything under it too.
    named = [p.rstrip(".") for p in PATH.findall(scope)] + re.findall(r"(?<![\w/.-])([\w.-]+/)(?![\w*?+-])", scope)
    for name in sorted(set(record.get("touched", [])) | set(record.get("failing", []))):
        if not any(matches(name, p) for p in named):
            findings.append({"kind": "probe", "message": f"the probe touched or broke {name}; name it in Scope or Out of"
                             " scope, with what the seat does about it"})
    return findings


CRITICAL = re.compile(r"\bblocks\b.*\bREQ-\d+|\bbreaks main\b|\bloses data\b", re.I | re.S)


def priority(title, values):
    """owner, 2026-11-04: land features first; fix a bug now only if it blocks a feature, breaks main or loses data."""
    found = []
    advances, critical = values.get("advances", "").strip(), values.get("critical", "").strip()
    if not advances and not critical:
        found.append({"kind": "priority", "message": "say what it lands: Advances: REQ-NNNN and the acceptance line it"
                      " moves forward, or Critical: blocks REQ-NNNN / breaks main / loses data; else it goes on the triage board"})
    if advances and not re.search(r"\bREQ-\d+\b", advances):
        found.append({"kind": "priority", "message": "Advances names no REQ item"})
    if critical and not CRITICAL.search(critical):
        found.append({"kind": "priority", "message": "Critical must say it blocks a named REQ, breaks main or loses data"})
    if not ID.search(values.get("planning ids", "")):
        found.append({"kind": "priority", "message": "Planning IDs must name items, not the IDs a file already cites"})
    if (title.startswith("Records:") or re.search(r"\baudit\b", title, re.I)) and not critical:
        found.append({"kind": "priority", "message": "audits and records work wait on the triage board unless critical"})
    return found


def check_branches(text, builds_on, paths, git):
    """Builds on tickets must be merged on origin/main; an in-flight seat branch touching the scope must be named."""
    findings = []
    try:
        git("fetch", "origin")
    except ValueError as exc:
        findings.append({"kind": "note", "message": f"git fetch origin failed, so origin is as last fetched ({exc})"})
    try:
        git("rev-parse", "--verify", "--quiet", "origin/main")
    except ValueError:
        # A checkout with no origin/main (a scratch clone, a test's linked worktree) can't answer either question.
        findings.append({"kind": "note", "message": "no origin/main here, so the depends and overlap checks were skipped"})
        return findings
    # Merge subjects end ".../ticket-N"; "#N" would also match pull request numbers.
    for number in sorted(set(re.findall(r"(?<![\w-])(\d+)\b", builds_on)), key=int):
        if not git("log", "origin/main", "--merges", "-E", "--grep", f"/ticket-{number}$", "--format=%h").strip():
            findings.append({"kind": "depends", "message": f"ticket {number} isn't merged on origin/main"})
    if not paths:
        return findings
    branches = git("for-each-ref", "--no-merged=origin/main", "--format=%(refname:short)", "refs/remotes/origin/seat/")
    for branch in branches.split():
        changed = git("diff", "--name-only", f"origin/main...{branch}").splitlines()
        touched = sorted(f for f in changed if f not in SHARED and any(matches(f, p) for p in paths))
        number = re.search(r"ticket-(\d+)$", branch)
        if touched and not (number and re.search(rf"(?<!\d){number.group(1)}(?!\d)", text)):
            label = f"ticket {number.group(1)}" if number else branch
            findings.append({"kind": "overlap",
                             "message": f"{label} touches {', '.join(touched)}; name it in Scope with what it adds"})
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("draft", type=Path)
    parser.add_argument("--amend", action="store_true",
                        help="check an amendment that widens scope: only its Scope and Probe lines")
    args = parser.parse_args()
    try:
        text = args.draft.read_text(encoding="utf-8")
        findings = check_probe(sections_of(text), run_git, read_probe) if args.amend else check(text)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"Ticket check failed: {exc}", file=sys.stderr)
        return 1
    for finding in findings:
        print(f"{finding['kind']}: {finding['message']}")
    # A note says how the check ran, not what is wrong with the draft.
    faults = [finding for finding in findings if finding["kind"] != "note"]
    if not faults:
        print("No findings")
    return int(bool(faults))


if __name__ == "__main__":
    sys.exit(main())
