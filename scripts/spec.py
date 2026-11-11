#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Render planning records as a readable spec, or read back one delivery task before its ticket.

  spec.py render [--out PATH]   the whole spec, from the records (never hand-written)
  spec.py ticket IMP-0007       what the task serves, the rules it follows, its checks and any gaps

Read-only apart from --out. `ticket` exits 1 when it finds gaps, so a hook or lead can gate on it.
Planning-method starter items (kind: method) describe the kit itself and are left out.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import sys

from validate_traceability import TraceError, read_records, read_yaml, resolve_record


def load(root):
    _, items, _ = read_records(root)
    items = {identity: item for identity, item in items.items() if item["kind"] != "method"}
    memory = resolve_record(root / "memory.yaml")
    name = read_yaml(memory).get("project", {}).get("name") if memory.is_file() else None
    return items, name or root.name


def live(items, prefix=None, kinds=None):
    return [item for identity, item in sorted(items.items()) if item["status"] != "retired"
            and (prefix is None or identity.startswith(prefix)) and (kinds is None or item["kind"] in kinds)]


def linked(items, target, relation, prefix):
    return [item for item in live(items, prefix)
            if any(link["id"] == target and link["relation"] == relation for link in item["links"])]


def rules(items):
    return [item for item in live(items, "BRN", {"standing_rule"}) if item["status"] == "accepted"]


def heading(item):
    return f"**{item['id']}** {item['title']} ({item['kind'].replace('_', ' ')}, {item['status']})"


def body(item):
    lines = [item["description"].strip()]
    if "mockup" in item:
        approval = item["mockup"]["approval"]
        when = f" on {approval['date']}" if "date" in approval else ""
        note = f": {approval['note']}" if "note" in approval else ""
        lines.append(f"Mockup: `{item['mockup']['path']}` ({approval['state']}{when}{note})")
    for source in item.get("sources", []):
        lines.append(f"Source: {source['ref']} (checked {source['checked']})")
    for number, step in enumerate(item.get("steps", []), 1):
        lines.append(f"{number}. {step}")
    return lines


def block(item, indent=""):
    return [indent + "- " + heading(item)] + [indent + "  " + line for text in body(item) for line in text.splitlines()]


def build_order(items):
    tasks = {item["id"]: item for item in live(items, "IMP")}
    order, done = [], set()

    def visit(identity):
        if identity in done:
            return
        done.add(identity)
        for link in tasks[identity]["links"]:
            if link["relation"] == "depends_on" and link["id"] in tasks:
                visit(link["id"])
        order.append(tasks[identity])

    for identity in sorted(tasks):
        visit(identity)
    return order


def checks(items, requirement):
    return linked(items, requirement, "verifies", "TST")


def render(items, name):
    out = [f"# {name}: spec", "", "Rendered from the planning records by `scripts/spec.py render`. "
           "Change the records, not this text.", ""]

    def section(title, entries):
        if entries:
            out.extend([f"## {title}", ""] + entries + [""])

    section("Standing rules (every task follows these)", [line for item in rules(items) for line in block(item)])
    goals = []
    for goal in live(items, "REQ", {"goal"}):
        goals += block(goal)
        for check in checks(items, goal["id"]):
            goals += block(check, "  ")
    section("Goals, with the checks that prove them", goals)
    requirements = []
    for requirement in live(items, "REQ", {"requirement", "constraint"}):
        requirements += block(requirement)
        for check in checks(items, requirement["id"]):
            requirements += block(check, "  ")
    section("Requirements and their checks", requirements)
    section("Architecture", [line for item in live(items, "ARC") for line in block(item)])
    order = []
    for number, task in enumerate(build_order(items), 1):
        serves = ", ".join(link["id"] for link in task["links"] if link["relation"] == "implements")
        order += [f"{number}. {heading(task)}; serves {serves}"] + ["   " + line for line in body(task)]
    section("Build order", order)
    for title, kinds in (("Open questions", {"open_question"}), ("Decisions", {"decision"}),
                         ("Research", {"research_finding"}), ("Terms", {"term"})):
        section(title, [line for item in live(items, "BRN", kinds) for line in block(item)])
    waiting = [idea for idea in live(items, "BRN", {"idea"}) if not linked(items, idea["id"], "derives_from", "REQ")]
    section("Ideas not yet requirements", [line for item in waiting for line in block(item)])
    return "\n".join(out).rstrip() + "\n"


def ticket(items, identity):
    if identity not in items or not identity.startswith("IMP-"):
        raise TraceError(f"{identity} is not a delivery task in the records")
    task = items[identity]
    out, gaps = [f"# Ticket read-back: {heading(task)}", ""] + body(task) + [""], []
    served = [items[link["id"]] for link in task["links"] if link["relation"] == "implements" and link["id"] in items]
    out += ["## Serves", ""] + [line for item in served for line in block(item)] + [""]
    followed = [rule for rule in rules(items) if rule["id"] in task["origin_ids"]]
    out += ["## Standing rules", ""] + ([line for rule in followed for line in block(rule)] or ["- none"]) + [""]
    out += ["## Checks", ""]
    for requirement in (item for item in served if item["id"].startswith("REQ-")):
        found = checks(items, requirement["id"])
        out += [line for check in found for line in block(check)]
        if not found:
            gaps.append(f"{requirement['id']} has no test or user check")
        mockup = requirement.get("mockup")
        if mockup and mockup["approval"]["state"] != "approved":
            gaps.append(f"{requirement['id']} mockup is {mockup['approval']['state']}, not approved")
    out.append("")
    for rule in rules(items):
        if rule["id"] not in task["origin_ids"]:
            gaps.append(f"does not derive from standing rule {rule['id']} ({rule['title']})")
    for origin in task["origin_ids"]:
        if origin in items and items[origin]["kind"] == "open_question" and items[origin]["status"] == "draft":
            gaps.append(f"rests on open question {origin} ({items[origin]['title']})")
    for link in task["links"]:
        target = items.get(link["id"])
        if target and link["reviewed_revision"] != target["revision"]:
            gaps.append(f"review of {link['id']} is stale (reviewed {link['reviewed_revision']}, current {target['revision']})")
        if target and link["relation"] == "depends_on" and target["status"] not in ("implemented", "verified"):
            gaps.append(f"depends on {link['id']}, which is {target['status']}")
    out += ["## Gaps", ""] + ([f"- {gap}" for gap in gaps] or ["- none"])
    return "\n".join(out) + "\n", bool(gaps)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("render").add_argument("--out", type=Path)
    commands.add_parser("ticket").add_argument("task")
    args = parser.parse_args()
    try:
        items, name = load(args.root.resolve())
        if args.command == "render":
            text, failed = render(items, name), False
        else:
            text, failed = ticket(items, args.task)
    except (TraceError, OSError, ValueError) as exc:
        print(f"Spec failed: {exc}", file=sys.stderr)
        return 2
    if args.command == "render" and args.out:
        args.out.write_text(text, encoding="utf-8", newline="\n")
        print(f"Wrote {args.out}")
    else:
        sys.stdout.buffer.write(text.encode("utf-8"))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
