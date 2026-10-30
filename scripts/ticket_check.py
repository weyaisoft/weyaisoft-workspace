# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Check a draft ticket for missing generated files, oversized audits and linked items."""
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
     "outputs": ["app/demo-image.json", "app/cas-image.json"],
     "cas_inputs": ["crates/capsule-compiler/src/emit.rs", "packages/cas/**"]},
]
ID = re.compile(r"\b(?:BRN|REQ|ARC|IMP|TST)-\d+\b")
SECTION = re.compile(r"(?im)^\s*(?:#+\s*)?(Goal|Planning IDs|Done when|Scope|Tests|Traceability)\s*:\s*")
PATH = re.compile(r"[\w.-]+(?:/[\w.*?+-]+)+/?")


def validator_impact(item):
    result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/validate_traceability.py"),
                             "--impact", item], cwd=ROOT, capture_output=True, text=True,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise ValueError(f"Impact check for {item} failed: {result.stderr.strip()}")
    return json.loads(result.stdout)["items"]


def matches(path, pattern):
    return fnmatch.fnmatchcase(path, pattern) or fnmatch.fnmatchcase(pattern, path) or (
        path.endswith("/**") and pattern.startswith(path[:-2])) or (
        path.endswith("/") and pattern.startswith(path)) or (
        pattern.endswith("/") and path.startswith(pattern))


def check(text, impact=None):
    title = next((line.strip().lstrip("#").strip() for line in text.splitlines() if line.strip()), "")
    sections = list(SECTION.finditer(text))
    values = {match.group(1).lower(): text[match.end():sections[i + 1].start() if i + 1 < len(sections) else len(text)]
              for i, match in enumerate(sections)}
    for name in ("goal", "planning ids", "done when", "scope", "tests"):
        if name not in values or not values[name].strip():
            raise ValueError(f"Missing or empty {name.title()} section")
    scope = re.split(r"\bout of scope\s*:", values["scope"], maxsplit=1, flags=re.I)[0]
    paths = [p.rstrip(".") for p in PATH.findall(scope)]
    paths = [p.rstrip("/") + "/" if (ROOT / p).is_dir() else p for p in paths]
    findings = []
    missing = set()
    for row in GENERATED:
        if any(matches(path, pattern) for path in paths for pattern in row["inputs"]):
            missing.update(output for output in row["outputs"]
                           if (output != "app/cas-image.json" or any(matches(p, pattern) for p in paths
                               for pattern in row["cas_inputs"]))
                           and not any(matches(output, p) for p in paths))
    for output in sorted(missing):
        findings.append({"kind": "stale", "message": f"Scope is missing generated file {output}"})
    ids = set(ID.findall(values["planning ids"]))
    targets = sorted(item for item in ids if item.startswith(("IMP-", "TST-")))
    if title.startswith("Records:") and len(targets) > 2:
        findings.append({"kind": "size", "message": "Records audit has more than two IMP/TST items; split it for one turn"})
    impact = impact or validator_impact
    linked = set()
    for item in targets:
        linked.update(impact(item))
    # Associate changes with the IDs in the same sentence or list item.
    for clause in re.split(r"[\n;]|(?<=[.!?])\s+|\b(?:and|but)\b", values["done when"], flags=re.I):
        transition = re.search(r"\b(?:change\w*|updat\w*|revis\w*|rais\w*|advanc\w*|mov\w*|"
                               r"mark\w*|set\w*|becom\w*|promot\w*|record\w*|add\w*)\b", clause, re.I)
        subject = re.search(r"\b(?:status|revision|revisions|revis\w*|evidence|verified|accepted|implemented|retired|draft)\b",
                            clause, re.I)
        if transition and subject and not re.search(r"\bunchanged\b", clause, re.I):
            for item in sorted(set(ID.findall(clause)) & linked - ids):
                findings.append({"kind": "linked", "message": f"Planning IDs missing linked item {item} changed in Done when"})
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("draft", type=Path)
    args = parser.parse_args()
    try:
        findings = check(args.draft.read_text(encoding="utf-8"))
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"Ticket check failed: {exc}", file=sys.stderr)
        return 1
    for finding in findings:
        print(f"{finding['kind']}: {finding['message']}")
    if not findings:
        print("No findings")
    return int(bool(findings))


if __name__ == "__main__":
    sys.exit(main())
