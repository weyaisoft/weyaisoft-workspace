"""The element and tool matrix (ARC-0014, REQ-0003, BRN-0011), generated from the kind and tool records only.

For every kind: its inputs, outputs, actions, the tools that work on it (named in the kind's tools and existing as a
tool record whose works_on names the kind or *) and the capabilities it may use. For every tool record: its permission,
capability and the kinds it works on. matrix() serves the matrix tool; markdown() writes docs/generated/matrix.md
(scripts/hud_matrix.py), which is never edited by hand.
"""
from __future__ import annotations

from synapse_hud.core.kinds import kind_name


def tool_records(store):
    """{name: tool record}, by name."""
    return {r["fields"]["name"]: r for r in sorted(store.nodes("tool"), key=lambda r: r["fields"]["name"])}


def works_on(tool, kind):
    on = tool["fields"]["works_on"]
    return "*" in on or kind in on


def kind_tools(kind_record, tools):
    """The tools that work on a kind: named in the kind's tools and a tool record that works on it."""
    name = kind_name(kind_record["id"])
    return [t for t in kind_record["fields"]["tools"] if t in tools and works_on(tools[t], name)]


def matrix(store):
    tools = tool_records(store)
    kinds = []
    for record in sorted(store.nodes("kind"), key=lambda r: r["id"]):
        f = record["fields"]
        kinds.append({"kind": kind_name(record["id"]), "description": record["description"],
                      "inputs": [{"name": i["name"], "description": i["description"]} for i in f["inputs"]],
                      "outputs": [{"name": o["name"], "description": o["description"]} for o in f["outputs"]],
                      "actions": [{"name": a["name"], "description": a["description"]} for a in f["actions"]],
                      "tools": kind_tools(record, tools), "capabilities": list(f["capabilities"])})
    rows = [{"name": name, "description": r["description"], "permission": r["fields"]["permission"],
             "capability": r["fields"]["capability"], "works_on": list(r["fields"]["works_on"])}
            for name, r in tools.items()]
    return {"kinds": kinds, "tools": rows}


def _cell(items):
    return ", ".join(items) if items else "-"


def markdown(m):
    lines = ["# Element and tool matrix", "",
             "Generated from the kind and tool records by `scripts/hud_matrix.py` (ARC-0014). Never edit by hand: "
             "change the records and run it again.", "",
             "## Kinds", "",
             "| Kind | Inputs | Outputs | Actions | Tools | Capabilities |",
             "| --- | --- | --- | --- | --- | --- |"]
    for k in m["kinds"]:
        lines.append(f"| {k['kind']} | {_cell([i['name'] for i in k['inputs']])} | "
                     f"{_cell([o['name'] for o in k['outputs']])} | {_cell([a['name'] for a in k['actions']])} | "
                     f"{_cell(k['tools'])} | {_cell(k['capabilities'])} |")
    lines += ["", "## Tools", "", "| Tool | Permission | Capability | Works on | Description |",
              "| --- | --- | --- | --- | --- |"]
    for t in m["tools"]:
        lines.append(f"| {t['name']} | {t['permission']} | {t['capability']} | {_cell(t['works_on'])} | "
                     f"{t['description'].replace('|', '/')} |")
    return "\n".join(lines) + "\n"
