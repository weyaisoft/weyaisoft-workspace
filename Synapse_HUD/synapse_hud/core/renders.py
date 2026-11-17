"""The render tool (ARC-0012, REQ-0015): asset sheets of any part of the HUD, drawn off-screen by WebView2 with the HUD's
own drawing code, their layers, and saved renders with labels and pinned comments.

A render is planned here as a job for the render page (synapse_hud/pages/render.html, render.js, render.css): tiles of
docks, elements, a store's entries or its icons, or the whole scene at a monitor size, one tile per subject, state and
theme, each a model from drawing.model() (the same function the live window draws from), so nothing is a lookalike.
capture.py loads the page in a WebView2 window that never shows on screen and captures it with WebView2's own capture.
The page draws the layers over the tiles from the records (wiring, where each setting came from) and its own
measurements (ids, bounds, gaps, alignment guides, problems), and before and after with the changed areas outlined.

Everything that can change is data: the style record style.render holds the sheet's look, the layer colours and sizes,
which view each state name stands for, the problem rules, how a change is found, the store renders are saved in and
the defaults (monitor size, columns) and the limits (tiles and pixels per render, unsaved renders kept per caller). A
render the caller has not saved is kept here until render_save saves it as a render record with its image as an asset
record (and, after a comparison, the side-by-side image too), or until the caller's newer unsaved renders push it out
and its image files are deleted; labels and comments are written to the saved records. Nothing here checks
permissions: the tool layer does that first.
"""
from __future__ import annotations

import base64
import json
import secrets
import threading
import time
from datetime import datetime, timezone

from ..host import place
from . import drawing
from .store import NotFound, StoreError
from .themes import theme_in_use
from .tree import Tree

STYLE = "style.render"
OWNER = "owner"
VIEW_SETS = ("edit", "menu", "tooltip", "force", "states")


class RenderError(StoreError):
    """A render that cannot be made or saved, in plain words."""


class NotOwner(RenderError):
    """Only the render's owner or the owner may do this."""


def _now(clock):
    return datetime.fromtimestamp(clock(), timezone.utc)


def _data_url(png):
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


class Renders:
    def __init__(self, store, behaviours=None, capture=None, clock=time.time, text_scale=None):
        self.store, self.behaviours, self.clock = store, behaviours, clock
        if capture is None:
            from .capture import capture
        self.capture = capture
        if text_scale is None:
            from ..host import win32
            text_scale = win32.text_scale
        # Windows' text size now (a percentage), read at each render: the live docks' text follows it (the host's
        # watch_display), so a render draws its text at it too, or it would not be what the owner sees.
        self.text_scale = text_scale
        self.tree = Tree(store)
        self.made = {}  # Render id -> what render_save writes, until it is saved.
        self.kept = {}  # Caller -> [(render id or None, [image files])], oldest first, until saved or dropped.
        self.lock = threading.Lock()

    # The style record.

    def style(self):
        rec = self.store.get(STYLE)
        if rec is None or rec["kind"] != "style":
            raise RenderError(f"there is no style record {STYLE}")
        f = rec["fields"]
        return {"vars": {"--" + k: drawing.css(v) for k, v in f["vars"].items()}, "options": f["options"]}

    # What a render touches (the tool layer checks each for the caller first).

    def touches(self, args):
        """(every node a render shows, the plan make() draws): the nodes named, everything drawn in each tile (all a
        dock or element holds and the branch above it, an open menu's entries wherever their menu records sit, icons,
        the theme and its skin), the nodes the wiring and sources layers name, and for a saved render shown or compared
        with, the render, its images and the nodes drawn in it that still exist. The tool layer checks each for the
        caller and passes the same plan to make(), so what is checked is what is drawn."""
        out, plan = list(args.get("nodes") or []), None
        if args.get("saved"):
            out += self._saved_touches(args["saved"])
        else:
            plan = self.plan(args)
            for tile in plan[0]["sheet"]["tiles"]:
                out += self._tile_touches(tile)
        if args.get("compare"):
            out += self._saved_touches(args["compare"])
        return list(dict.fromkeys(out)), plan

    def _tile_touches(self, tile):
        out, named = [], []
        for frame in tile["frames"]:
            m = frame["model"]
            out += list(m["nodes"]) + list(m["assets"]) + [m["theme"]["id"]]
            out += [n for a in m["assets"] for n in self.shows(a)]  # A saved render's image drawn as an icon.
            named += [m["theme"]["skin"]] if m["theme"]["skin"] else []
            shown = m["view"].get("menu")
            if shown in m["nodes"] and shown in m["menus"]:
                out += [e["id"] for s in m["menus"][shown]["sections"] for e in s["entries"]]
        for w in tile.get("wiring") or []:
            named += [w["from"], w["behaviour"], *w["to"], *(c["control"] for c in w["controls"])]
        for node_id, found in (tile.get("sources") or {}).items():
            named += [node_id, *found["from"]]
        return out + [n for n in named if self.store.get(n) is not None]  # A wiring target may be a name, not a node.

    def _saved_touches(self, render_id):
        f = self._saved(render_id)["fields"]
        out = [render_id] + [n for n in (f["image"], f.get("compare_image")) if n and self.store.get(n) is not None]
        out += [c["id"] for c in self.store.children(render_id) if c["kind"] == "comment"]  # Shown with it.
        return out + self.shows(render_id)

    def shows(self, node_id):
        """The nodes that still exist which a saved render, or either of its images, shows: what it drew and its
        themes, and the render it was compared with and what that shows. Empty for any other node. The tool layer
        checks these wherever the render or its images are seen, so a saved render never shows what the caller may
        not see."""
        out, todo, seen = [], [node_id], set()
        while todo:
            rec = self._render_of(todo.pop())
            if rec is None or rec["id"] in seen:
                continue
            seen.add(rec["id"])
            f = rec["fields"]
            drawn = [n for t in f.get("tiles") or [] for n in t["nodes"]] + list(f["subject"].get("nodes") or [])
            drawn += list(f["subject"].get("themes") or []) + [f["subject"].get("compare")]
            for n in drawn:
                if n and n != node_id and n not in out and self.store.get(n) is not None:  # Since deleted: pixels.
                    out.append(n)
                    todo.append(n)
        return out

    def _render_of(self, node_id):
        """The saved render node_id is, or whose image or before-and-after image it is; else None."""
        node = self.store.get(node_id)
        if node is not None and node["kind"] == "asset":
            node = self.store.get(node_id.rsplit(".", 1)[0])
            if node is None or node_id not in (node["fields"].get("image"), node["fields"].get("compare_image")):
                return None
        return node if node is not None and node["kind"] == "render" else None

    def themes(self, args):
        asked = args.get("themes") or [theme_in_use(self.store)["id"]]
        if "*" in asked:
            return [t["id"] for t in sorted(self.store.nodes("theme"), key=lambda t: t["label"].lower())]
        for theme_id in asked:
            node = self.store.get(theme_id)
            if node is None or node["kind"] != "theme":
                raise NotFound(f"no theme {theme_id!r}")
        return list(asked)

    def _get(self, node_id):
        node = self.store.get(node_id)
        if node is None:
            raise NotFound(f"no node {node_id!r}")
        return node

    def _drawable(self, node):
        kind = self.store.kinds.by_name.get(node["kind"])
        return bool(kind and kind["fields"].get("render")) and node["kind"] != "menu"

    # Planning.

    def plan(self, args):
        """(job for the render page, subject) for a render request."""
        st = self.style()
        o = st["options"]
        layers = [name for name in args.get("layers") or [] if name in o["layers"]]
        states = args.get("states") or ["normal"]
        themes = self.themes(args)
        monitor = {**o["monitor"], **(args.get("monitor") or {})}
        tiles, nodes = [], []
        items = self._items(args)
        extra = {**(args.get("view") or {}), "text_scale": self.text_scale()}
        for theme_id in themes:
            theme = self.store.get(theme_id)
            for item in items:
                for state in states:
                    tiles.append(self._tile(item, state, theme, extra, layers, monitor, o))
            nodes += [i["subject"] for i in items if i["subject"] not in nodes]
        if not tiles:
            raise RenderError("there is nothing to draw: name docks, elements, a store or its icons, or the scene")
        limits = o["limits"]
        if len(tiles) > limits["tiles"]:
            raise RenderError(f"{len(tiles)} tiles is more than one render draws ({limits['tiles']}, style.render "
                              f"options.limits.tiles): ask for fewer subjects, states or themes")
        if args.get("scene") and monitor["width"] * monitor["height"] * monitor["scale"] ** 2 > limits["pixels"]:
            raise RenderError(f"a {monitor['width']} x {monitor['height']} monitor at scale {monitor['scale']} is more "
                              f"pixels than one render draws ({limits['pixels']}, style.render options.limits.pixels)")
        columns = args.get("columns") or (len(states) if len(states) > 1 else min(len(tiles), o["columns"]))
        names = ", ".join(nodes[:3]) + (f" and {len(nodes) - 3} more" if len(nodes) > 3 else "")
        title = args.get("title") or (f"{names}: {len(states)} state{'s' * (len(states) != 1)} in "
                                      f"{len(themes)} theme{'s' * (len(themes) != 1)}")
        note = "Layers: " + (", ".join(layers) if layers else (o.get("words") or {}).get("nothing", "none"))
        job = {"mode": "sheet", "style": st, "title": title, "note": note, "scale": monitor["scale"],
               "max_pixels": limits["pixels"],
               "sheet": {"columns": columns, "layers": layers, "storyboard": "storyboard" in layers, "tiles": tiles}}
        subject = {"nodes": nodes, "states": list(states), "themes": themes, "layers": layers,
                   "scene": bool(args.get("scene")), "compare": args.get("compare")}
        return job, subject

    def _items(self, args):
        """What gets a tile per state and theme: {subject, root, keep (the branch to draw), icon, scene}."""
        out = []
        if args.get("scene"):
            out.append({"subject": "scene", "scene": True})
        for node_id in args.get("nodes") or []:
            node = self._get(node_id)
            if node["kind"] == "store":
                for c in self.store.children(node_id):
                    if self._drawable(c) or c["kind"] == "asset":
                        out.append(self._item(c))
            elif node["kind"] == "asset" or self._drawable(node):
                out.append(self._item(node))
            else:
                raise RenderError(f"{node_id} is a {node['kind']}, which is not drawn")
        return out

    def _item(self, node):
        if node["kind"] == "asset":
            return {"subject": node["id"], "icon": node["id"]}
        path = self.tree.path(node["id"])
        docks = [n for n in path if n["kind"] == "dock"]
        if not docks:
            raise RenderError(f"{node['id']} is not in a dock")
        root = docks[-1] if node["kind"] != "dock" else node
        branch = [n["id"] for n in path[path.index(root):]]
        return {"subject": node["id"], "root": root["id"], "keep": branch}

    def _tile(self, item, state, theme, extra, layers, monitor, o):
        caption = {"node": item["subject"], "state": state, "theme": theme["label"]}
        light = bool(theme["fields"].get("light"))
        if item.get("scene"):
            frames = []
            for dock in drawing.shown_docks(self.store):
                if (self.tree.settings(dock["id"])["values"].get("show") or {}).get("when") == "opened":
                    continue  # The settings window: shown only while its button has it open, so not in the scene.
                view = self._view(state, dock["id"], extra, o)
                model = drawing.model(self.store, dock["id"], view, theme["id"])
                values = self.tree.settings(dock["id"])["values"]  # On the layout grid: its anchor and offsets.
                frames.append({"model": model, "place": place.on_grid(values.get("placement"), values.get("grid"))})
            return {"caption": caption, "light": light, "frames": frames, "root": "scene",
                    "monitor": {"width": monitor["width"], "height": monitor["height"]},
                    **self._layer_data(frames, layers)}
        if item.get("icon"):
            model = self._icon_model(item["icon"], state, theme, extra, o)
            frames = [{"model": model, "place": None}]
            return {"caption": caption, "light": light, "frames": frames, "root": item["icon"], "monitor": None,
                    **self._layer_data(frames, layers)}
        view = self._view(state, item["subject"], extra, o)
        model = drawing.model(self.store, item["root"], view, theme["id"])
        keep = item["keep"]
        for parent, child in zip(keep, keep[1:]):  # Only the branch down to the element named.
            if parent in model["nodes"]:
                model["nodes"][parent]["children"] = [child]
        frames = [{"model": model, "place": None}]
        return {"caption": caption, "light": light, "frames": frames, "root": item["subject"], "monitor": None,
                **self._layer_data(frames, layers)}

    def _view(self, state, subject_id, extra, o):
        """The view a state name stands for (style.render options.states, else options.other_state), on the subject:
        a button, or every button in a dock; then the caller's own view on top. Renders are always still."""
        node = self._get(subject_id)
        buttons = [n["id"] for n in self.tree.subtree(subject_id) if n["kind"] == "button"]
        view = {"states": {}, "values": {}, "force": {}, "still": True}
        for rule in o["states"].get(state, o["other_state"]):
            on = rule.get("on")
            targets = {"subject": [node["id"]], "buttons": buttons, "first_button": buttons[:1]}.get(on, [])
            value = rule.get("to")
            if isinstance(value, str):
                value = value.replace("{state}", state)
            if rule["set"] not in VIEW_SETS:
                raise RenderError(f"style.render: a state can set {', '.join(VIEW_SETS)}, not {rule['set']}")
            if rule["set"] == "edit":
                view["edit"] = bool(value)
            elif rule["set"] in ("menu", "tooltip"):
                view[rule["set"]] = targets[0] if targets else None
            else:
                for t in targets:
                    view[rule["set"]][t] = value
        for key, value in extra.items():
            view[key] = {**view.get(key, {}), **value} if isinstance(value, dict) else value
        return view

    def _icon_model(self, asset_id, state, theme, extra, o):
        """An icon drawn as the HUD draws it: on a key in the empty dock (style.render options.icon_dock)."""
        dock = o["icon_dock"]
        model = drawing.model(self.store, dock, {"still": True, "text_scale": extra.get("text_scale")}, theme["id"])
        node = self._get(asset_id)
        settings = model["nodes"][dock]["settings"]
        model["nodes"][asset_id] = {"id": asset_id, "kind": "button", "label": node["label"],
                                    "description": node["description"], "parent_id": dock,
                                    "fields": {"label": node["label"], "icon": asset_id}, "settings": settings,
                                    "children": []}
        model["nodes"][dock]["children"] = [asset_id]
        button = self.store.kinds.by_name["button"]["fields"]["render"]
        model["kinds"]["button"] = {"render": button}
        styles = drawing._styles(self.store, drawing.Registry(self.store).look())
        if "button" in styles:
            model["styles"]["button"] = {"looks": styles["button"]["looks"], "options": styles["button"]["options"]}
        drawable = drawing.asset(self.store, asset_id)
        if drawable is None:
            model["problems"].append(f"{asset_id}: missing or not drawable; its first letter is shown")
        else:
            model["assets"][asset_id] = drawable
        view = {"states": {}, "values": {}, "force": {}, "still": True}
        rules = o["states"].get(state, o["other_state"])
        for rule in rules:
            value = rule.get("to")
            if isinstance(value, str):
                value = value.replace("{state}", state)
            if rule["set"] in ("force", "states"):
                view[rule["set"]][asset_id] = value
        for key, value in extra.items():
            view[key] = {**view.get(key, {}), **value} if isinstance(value, dict) else value
        model["view"] = {**model["view"], **view}
        return model

    def _layer_data(self, frames, layers):
        """What the page cannot measure: the wiring of every drawn element and where its settings came from."""
        out = {"wiring": [], "sources": {}}
        ids = [nid for f in frames for nid in f["model"]["nodes"] if self.store.get(nid) is not None]
        if "wiring" in layers and self.behaviours is not None:
            for nid in ids:
                wire = self._wire(nid)
                if wire:
                    out["wiring"].append(wire)
        if "sources" in layers:
            for nid in ids:
                found = self.tree.settings(nid)["sources"]
                own = sorted(k for k, src in found.items() if src == nid)
                inherited = {}
                for k, src in sorted(found.items()):
                    if src != nid and not src.startswith("kind."):
                        inherited.setdefault(src, []).append(k)
                defaults = sum(1 for src in found.values() if src.startswith("kind."))
                if own or inherited:
                    out["sources"][nid] = {"own": own, "from": inherited, "defaults": defaults}
        return out

    def _wire(self, node_id):
        node = self.store.get(node_id)
        if not isinstance((node["fields"] or {}).get("behaviour"), str):
            return None
        try:
            element, behaviour = self.behaviours.target(node_id)
            name = behaviour["fields"]["capability"]
            inputs = behaviour["fields"].get("inputs") or {}
            bound, _, problems = self.behaviours.bind(element, inputs)
            targets = []
            if not problems:
                cap = self.behaviours.registry.get(name)
                targets = [t for t in cap.targets(bound, element) if isinstance(t, str)]
        except Exception:  # noqa: BLE001 - a behaviour that cannot run has no wiring to draw.
            return None
        feeds = [{"input": k, "control": v["$control"]} for k, v in inputs.items()
                 if isinstance(v, dict) and isinstance(v.get("$control"), str)]
        settings = [{"input": k, "setting": v["$setting"]} for k, v in inputs.items()
                    if isinstance(v, dict) and isinstance(v.get("$setting"), str)]
        return {"from": node_id, "behaviour": behaviour["id"], "capability": name,
                "to": [t for t in targets if t != node_id], "controls": feeds, "settings": settings}

    # Making a render.

    def make(self, caller, args, plan=None):
        """Render, keep the image as an asset file and answer what was drawn, where and what problems were found.
        plan: the (job, subject) touches() answered, so what is drawn is what the tool layer checked."""
        st = self.style()
        timeout = st["options"]["capture_timeout_s"]
        if args.get("saved"):
            return self._show_saved(caller, args["saved"], st, timeout)
        job, subject = plan or self.plan(args)
        shot = self.capture(job, timeout)
        scale = job["scale"]
        sha = self.store.add_file(shot["png"])
        tiles = [self._tile_report(t, scale) for t in shot["report"]["tiles"]]
        problems = list(shot["report"]["problems"])
        subject.update(width=shot["width"], height=shot["height"])
        made_at = _now(self.clock)
        render_id = f"render.{made_at.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}"
        reply = {"render": render_id, "image": self._image(sha, shot), "compare_image": None, "saved": False,
                 "subject": subject, "tiles": tiles, "problems": problems, "changes": []}
        compare_sha = None
        if args.get("compare"):
            before = self._saved(args["compare"])
            before_png = self._image_bytes(before["fields"]["image"])
            words = st["options"]["words"]
            cjob = {"mode": "compare", "style": st, "scale": scale, "max_pixels": st["options"]["limits"]["pixels"],
                    "title": f"{words['before']} and {words['after'].lower()}: {', '.join(subject['nodes'])}",
                    "note": "", "compare": {
                        "before": {"src": _data_url(before_png), "caption": f"{words['before']}: {before['id']}",
                                   "at": before["fields"]["made_at"]},
                        "after": {"src": _data_url(shot["png"]), "caption": f"{words['after']}: {render_id}",
                                  "at": made_at.isoformat(timespec="seconds")}}}
            cshot = self.capture(cjob, timeout)
            compare_sha = self.store.add_file(cshot["png"])
            reply["compare_image"] = self._image(compare_sha, cshot)
            reply["changes"] = [[round(v, 1) for v in box] for box in cshot["report"]["changes"]]
        with self.lock:
            self.made[render_id] = {"caller": caller, "subject": subject,
                                    "made_at": made_at.isoformat(timespec="seconds"), "image": sha,
                                    "compare_image": compare_sha, "tiles": tiles, "problems": problems,
                                    "title": job["title"], "note": job["note"]}
            self._keep(caller, render_id, [sha, compare_sha], st)
        return reply

    def _keep(self, caller, render_id, files, st):
        """Keep the caller's newest unsaved images (style.render options.limits.unsaved); older ones are dropped and
        their files deleted unless a record or another kept render still uses them. Called holding self.lock."""
        kept = self.kept.setdefault(caller, [])
        kept.append((render_id, [f for f in files if f]))
        while len(kept) > st["options"]["limits"]["unsaved"]:
            old_id, old_files = kept.pop(0)
            self.made.pop(old_id, None)
            used = {f for k in self.kept.values() for _, fs in k for f in fs}
            used |= self.store.files_in_use()
            for sha in old_files:
                if sha not in used:
                    try:
                        self.store.file_path(sha).unlink()
                    except OSError:
                        pass

    def _tile_report(self, tile, scale):
        def px(box):
            return [round(v * scale, 1) for v in box]
        return {"caption": tile["caption"], "box": px(tile["box"]),
                "nodes": {k: px(v) for k, v in tile["nodes"].items()}, "problems": [p[:500] for p in tile["problems"]]}

    def _image(self, sha, shot):
        return {"file": sha, "path": str(self.store.file_path(sha)), "width": shot["width"], "height": shot["height"],
                "media_type": "image/png"}

    def _saved(self, render_id):
        rec = self._get(render_id)
        if rec["kind"] != "render":
            raise RenderError(f"{render_id} is not a saved render")
        return rec

    def _image_bytes(self, asset_id):
        asset = self.store.get(asset_id) if asset_id else None
        source = (asset or {}).get("fields", {}).get("source") or {}
        if not asset or asset["kind"] != "asset" or "file" not in source:
            raise RenderError(f"the image {asset_id} is missing")
        try:
            return self.store.file_path(source["file"]).read_bytes()
        except OSError:
            raise RenderError(f"the image file of {asset_id} is missing") from None

    def _show_saved(self, caller, render_id, st, timeout):
        """A saved render as the owner sees it: its image with its labels and its comments pinned on it."""
        rec = self._saved(render_id)
        f = rec["fields"]
        png = self._image_bytes(f["image"])
        comments = []
        for n, c in enumerate([c for c in self.store.children(render_id) if c["kind"] == "comment"], start=1):
            pin = c["fields"].get("pin")
            shown = None
            if pin and "x" in pin:
                shown = {"x": pin["x"], "y": pin["y"]}
            elif pin and "node" in pin:
                box = self._pinned_box(f.get("tiles") or [], pin)
                shown = {"box": box} if box else None
            comments.append({"n": n, "text": c["fields"]["text"], "by": c["fields"]["by"], "at": c["fields"]["at"],
                             "pin": shown, "node": (pin or {}).get("node")})
        scale = 1
        job = {"mode": "saved", "style": st, "scale": scale, "max_pixels": st["options"]["limits"]["pixels"],
               "title": rec["label"], "note": rec["description"],
               "saved": {"src": _data_url(png), "id": render_id, "labels": f["labels"], "by": f["made_by"],
                         "at": f["made_at"], "width": f["subject"]["width"], "height": f["subject"]["height"],
                         "comments": comments}}
        shot = self.capture(job, timeout)
        sha = self.store.add_file(shot["png"])
        with self.lock:
            self._keep(caller, None, [sha], st)
        return {"render": render_id, "image": self._image(sha, shot), "compare_image": None, "saved": True,
                "subject": f["subject"], "tiles": f.get("tiles") or [], "problems": f.get("problems") or [],
                "changes": []}

    @staticmethod
    def _pinned_box(tiles, pin):
        wanted = pin.get("tile")
        for i, tile in enumerate(tiles):
            if (wanted is None or wanted == i) and pin["node"] in tile["nodes"]:
                return tile["nodes"][pin["node"]]
        return None

    # Saving, labels and comments.

    def save(self, caller, args, store_id):
        with self.lock:  # An image is not dropped while its render is being saved.
            return self._save(caller, args, store_id)

    def _save(self, caller, args, store_id):
        made = self.made.get(args["render"])
        if made is None or (made["caller"] != caller and caller != OWNER):
            raise NotFound(f"no unsaved render {args['render']} of yours; render it again")
        home = self._get(store_id)
        entries = home["fields"].get("entry_kinds") or []
        if home["kind"] != "store" or not ({"render", "*"} & set(entries)):
            raise RenderError(f"{store_id} is not a store of renders")
        render_id = args["render"]
        labels = list(dict.fromkeys(args.get("labels") or []))

        def asset(suffix, sha, what):
            return {"id": f"{render_id}.{suffix}", "parent_id": store_id, "kind": "asset", "label": f"{render_id} {what}",
                    "description": f"The {what} of render {render_id}.", "order": 0, "owner": caller, "lifetime": None,
                    "fields": {"asset_type": "image", "source": {"file": sha, "media_type": "image/png"}},
                    "settings": {}, "permissions": []}

        with self.store.tx():
            self.store.create(asset("image", made["image"], "image"))
            if made["compare_image"]:
                self.store.create(asset("compare", made["compare_image"], "before and after image"))
            done = self.store.create({
                "id": render_id, "parent_id": store_id, "kind": "render",
                "label": (args.get("label") or made["title"])[:200],
                "description": (args.get("description") or made["note"])[:500], "order": 0, "owner": caller,
                "lifetime": None, "settings": {}, "permissions": [],
                "fields": {"subject": made["subject"], "made_at": made["made_at"], "made_by": made["caller"],
                           "image": f"{render_id}.image", "labels": labels,
                           "compare_image": f"{render_id}.compare" if made["compare_image"] else None,
                           "tiles": made["tiles"], "problems": [p[:500] for p in made["problems"]]}})
        del self.made[render_id]
        for k in self.kept.values():
            k[:] = [e for e in k if e[0] != render_id]
        return {"saved": render_id, "store": store_id, "image": f"{render_id}.image",
                "compare_image": done["fields"]["compare_image"], "labels": labels, "revision": done["revision"]}

    def label(self, caller, args):
        rec = self._saved(args["render"])
        remove = args.get("remove") or []
        if remove and caller not in (OWNER, rec["owner"]):
            raise NotOwner(f"only the owner of {rec['id']} or the owner removes its labels")
        labels = [x for x in rec["fields"]["labels"] if x not in remove]
        labels += [x for x in args.get("add") or [] if x not in labels]
        done = self.store.update(rec["id"], {"fields": {**rec["fields"], "labels": labels}}, rec["revision"])
        return {"render": rec["id"], "labels": labels, "revision": done["revision"]}

    def comment(self, caller, args):
        rec = self._saved(args["render"])
        pin = args.get("pin")
        f = rec["fields"]
        if pin and "x" in pin and (pin["x"] > f["subject"]["width"] or pin["y"] > f["subject"]["height"]):
            raise RenderError(f"pin: the spot is outside the image ({f['subject']['width']} x "
                              f"{f['subject']['height']})")
        if pin and "node" in pin and self._pinned_box(f.get("tiles") or [], pin) is None:
            raise RenderError(f"pin: {pin['node']} is not drawn in "
                              f"{'that tile of ' if 'tile' in pin else ''}{rec['id']}")
        taken = {c["id"] for c in self.store.children(rec["id"])}
        n = len(taken) + 1
        while f"{rec['id']}.comment.{n}" in taken:
            n += 1
        comment_id = f"{rec['id']}.comment.{n}"
        done = self.store.create({
            "id": comment_id, "parent_id": rec["id"], "kind": "comment", "label": f"Comment {n}",
            "description": args["text"][:200], "order": n, "owner": caller, "lifetime": None, "settings": {},
            "permissions": [], "fields": {"text": args["text"], "by": caller,
                                          "at": _now(self.clock).isoformat(timespec="seconds"), "pin": pin}})
        return {"comment": comment_id, "render": rec["id"], "pin": pin, "revision": done["revision"]}


def job_json(job):
    """The job as the page reads it (job.js)."""
    return "window.JOB = " + json.dumps(job, ensure_ascii=False) + ";\n"
