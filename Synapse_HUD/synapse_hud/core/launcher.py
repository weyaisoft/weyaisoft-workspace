"""The launcher's commands (REQ-0049, docs/reference/overlay-buttons/launcher.md; Synapse_Overlay programs.py groups and
panel.html buildLauncher), from its launcher node's groups: a group's own entries, one entry per theme in the themes
store (the one in use marked), or one per camera here now. Each entry says what it runs (a behaviour under the
launcher given a choice, or a button pressed as the owner's click on it) and whether Enter may run it (by_key: every
shipped entry, the owner, 19 November 2026; the host counts only his own Enter key, host.py real_enter). The page is
sent only what it draws (shown); the window host finds an entry again here before running it, so it runs only if it
is still listed."""
from __future__ import annotations

from .themes import STORE_ID, theme_in_use

ID_MAX = 140  # An entry id: its group's id, a dot and a theme's or camera's id.
LABEL_MAX = 80


def _fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def _themes(store):
    return [n for n in store.children(STORE_ID) if n["kind"] == "theme"]


def page(store, node, cameras=None, keys=None):
    """{"groups": [{id, label, entries}], "words"}: every group that has an entry now, in the node's order. An entry is
    {id, label, icon, runs, current, run}; run (not sent to the page) is what it runs: behaviour and choice, or presses,
    with by_key and needs_shown. cameras: the cameras (cameras.Cameras) or None; keys: {hotkey action: the owner's key}."""
    f = node["fields"]
    groups = []
    for g in f["groups"]:
        entries = []
        if g["from"] == "entries":
            for e in g["entries"]:
                run = {k: e[k] for k in ("behaviour", "presses", "choice", "needs_shown") if k in e}
                run["by_key"] = bool(e["by_key"])
                runs = _fill(e["runs"], key=(keys or {}).get(e.get("hotkey"), "")) if e.get("hotkey") else e["runs"]
                entries.append({"id": f"{g['id']}.{e['id']}", "label": e["label"], "icon": e["icon"], "runs": runs,
                                "current": False, "run": run})
        elif g["from"] == "themes":
            try:
                in_use = theme_in_use(store)["id"]
            except Exception:  # noqa: BLE001 - no theme record to use: none is marked.
                in_use = None
            for t in _themes(store):
                current = t["id"] == in_use
                label = (t["label"] or t["id"])[:LABEL_MAX]
                entries.append({"id": f"{g['id']}.{t['id']}"[:ID_MAX], "label": label,
                                "icon": g.get("icon_current", g["icon"]) if current else g["icon"],
                                "runs": g.get("runs_current", g["runs"]) if current else _fill(g["runs"], label=label),
                                "current": current,
                                "run": {"behaviour": g["behaviour"], "choice": t["id"], "by_key": bool(g["by_key"])}})
        elif g["from"] == "cameras" and cameras is not None:
            for c in cameras.listing()["cameras"]:
                if not c["here"]:
                    continue
                label = str(c["name"])[:LABEL_MAX]
                entries.append({"id": f"{g['id']}.{c['id']}"[:ID_MAX], "label": label, "icon": g["icon"],
                                "runs": _fill(g["runs"], label=label), "current": False,
                                "run": {"behaviour": g["behaviour"], "choice": c["id"], "by_key": bool(g["by_key"])}})
        if entries:
            groups.append({"id": g["id"], "label": g["label"], "entries": entries})
    words = f["words"]
    return {"groups": groups, "words": {k: words[k] for k in ("search", "search_label", "none")}}


def shown(full):
    """The page as the launcher's page draws it: every entry without what it runs."""
    return {**full, "groups": [{**g, "entries": [{k: v for k, v in e.items() if k != "run"} for e in g["entries"]]}
                               for g in full["groups"]]}


def find(listed, entry_id):
    """The entry with this id in a page (full or shown), else None."""
    if not isinstance(entry_id, str):
        return None
    groups = (listed or {}).get("groups") or []
    return next((e for g in groups for e in g.get("entries") or [] if e.get("id") == entry_id), None)


def icons(node):
    """Every icon the node's entries may show (sent with the page's other icons)."""
    out = []
    for g in node["fields"]["groups"]:
        out += [e["icon"] for e in g.get("entries") or []] + [g[k] for k in ("icon", "icon_current") if g.get(k)]
    return list(dict.fromkeys(out))
