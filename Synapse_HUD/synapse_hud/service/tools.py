"""The tools agents call (ARC-0007, REQ-0009, BRN-0011): tool records answered by named tool capabilities.

A tool is a record of the tool kind in store.tools: name, description, input and output schemas, the kinds it works on,
the permission it needs and the capability it calls. Tools.call(caller, name, args) finds the record, checks args
against its input schema (nothing is ever fetched), and runs the capability it names from CAPABILITIES; a new tool
record whose capability exists needs no code. The generic tools: describe, find, act, create, move, delete and matrix;
the render tools (core/renders.py): render, render_save, render_label and render_comment; answer: the owner's answer to
the caller's own ask (with the grant, once, when he approved); the cameras' cameras_list and camera_window
(core/cameras/cameras.py, Synapse_Overlay's agent_tools.py): a read of the cameras, and a camera's own window, where
stop and close act at once and open and start (each turns a camera on) ask the owner first. No tool sets the camera pick.
The lights' lights_get and lights_set (core/lighting/lights.py, Synapse_Overlay's agent_tools.py): a read of the lights,
and lighting_off, lighting_brightness and lighting_follow set at once (DEC-0009), with the Lights panel's checks.
The settings' settings_get (core/settings.py Values, Synapse_Overlay's settings_get): the owner's settings with their
version, never a secret, waiting for a newer version when asked.
The voice's voice_set (core/voice/service.py, Synapse_Overlay's agent_tools.py): Speak and Volume set at once with the
settings' own checks; Speak off stops what is being said.
The attention tools (core/attention.py): attention_post, attention_get, attention_list, attention_withdraw and
attention_show (the bell moved to one of the layout's places, or the panel opened on the item, while the owner's
agents_call switch is on), each reaching only the caller's own items, checked as the tool's permission on
store.attention. A post keeps the
thread or pane the caller's identity claims (the bridge's X-Synapse-Identity, providers.py) with the token it was
posted with, so the owner's answer line goes back there.
The services' services_list and service_request (core/services_run.py, Synapse_Overlay's agent_tools.py): a read of
each service's state and what may be asked for it, and a request, always an ask on the Services panel's list in its
words, Enable included; with the grant it is checked again and done as the owner's own control does it.
The docks' dock_new (core/docks.py, Synapse_Overlay's agent_tools.py): a new dock of the owner's, empty or of his most
used apps (never a scripts dock), always an ask in config.new_dock's words; with the grant it is made as Make makes it.
The scene's pictures (core/scene.py, REQ-0048, Synapse_Overlay's scene_capture and scene_snapshot): scene_capture, a
real screen picture of the docks as the owner sees them, the HUD's windows let into screen captures for that picture only;
scene_snapshot, every HUD window pictured by its own browser. Each is checked as its tool's permission on every dock it
lists (the docks the caller can see; never the trusted ask surface, which the host never lets in or pictures).
The stack monitor's monitor_get and monitor_panel (Synapse_Overlay's agent_tools.py): a read of what the monitor last
read (the window host's sampler, as each source's record lets agents see it) and each linked host, checked as
describe on the panel; and the panel opened or shut at once as its key does, already so answering unchanged, otherwise
checked as act and action:monitor_panel on the panel's dock, which the permission defaults allow for agents and
providers (the overlay's monitor_panel never asks).

Who calls is the caller the service found from the verified token (tokens.py), never anything in the args. Every call
is answered for that caller and goes through the permission engine (core/permissions.py):

- The tool's permission is checked on every node the call touches, together with the write the capability itself
  makes (tool:create, tool:move, tool:delete, action:<name>), so a tool record cannot lend a weaker permission to a
  stronger write. The strictest answer stands: allow goes ahead, deny is refused, ask opens an ask for the owner and
  answers {answer: ask, ask_id}; the agent calls again with the same inputs and the grant his Approve gave. Each
  node that asks gets its own ask, in turn (and each action on it, unless the ask's own words say what the call
  does), so a call touching two asking nodes answers ask again with the first grant, and goes ahead with the grant
  from the last (issue 280).
- A tool must be one the node's kind lists in its tools (for delete, every node in the subtree it removes).
- Agents never answer an ask, set an approval mode or loosen a permission: no tool calls approve, refuse or
  set_approval_mode, and a write by anyone but the owner is refused when it touches the permission defaults
  (store.permissions), the permission kind (whose defaults set how long asks and grants last) or a principal (tokens
  are issued only with scripts/hud_tokens.py), when it removes or changes any permission rule (adding one only ever
  tightens: BRN-0009), and when a behaviour it runs would change a setting on one of those.
- Service records: an agent changes or removes only its own (owner is always the verified caller), never names a
  secret in one (secrets are the owner's, so tool.run would send his token to the agent's URL), never says how Synapse
  runs one or enables it (run_exe, run_args, run_cwd, enabled: an approved write would otherwise start that program
  hidden at every start) and never takes the name of an existing service (tool.run finds a service by name).
- Behaviours.check() runs before a behaviour, or an element that names one, is created or moved.
- The render tools check their own permission on every node a render draws or reads (a store's entries, the scene's
  docks, the themes, the saved renders it compares with), or on the store a render is saved in, or on the saved render
  labelled or commented on. Their writes are fixed: render and asset records saved into a store of renders, labels on
  a saved render (only its owner or the owner removes one) and comments under it, each owned by the caller.
- Fields a kind's schema marks writeOnly (a principal's token hash, a behaviour's inputs: a button's tool, inputs or
  program, REQ-0048) are never shown, and the entries of a sealed store are not shown to anyone but the owner. A
  button's behaviour is described by its capability alone (what kind of thing it runs). A press (act, hide) whose run
  failed tells the caller fixed words (RUN_FAILED); why goes only to the element's owner, in its run event.
"""
from __future__ import annotations

import json
import re

from jsonschema import Draft202012Validator
from referencing import Registry

from synapse_hud.core.attention import STORE as ATTENTION
from synapse_hud.core.attention import AttentionError
from synapse_hud.core.cameras.cameras import CameraError
from synapse_hud.core.screens.screens import ScreenError
from synapse_hud.core import approvals as approvals_mod
from synapse_hud.core import apps as apps_mod
from synapse_hud.core import containers as containers_mod
from synapse_hud.core import scene_read
from synapse_hud.core import themes as themes_mod
from synapse_hud.core import docks as docks_mod
from synapse_hud.core.capabilities import CapabilityError
from synapse_hud.core.kinds import rule
from synapse_hud.core.lighting import lights as lights_mod
from synapse_hud.core import feed as feed_mod
from synapse_hud.core import feed_views
from synapse_hud.core.feed import Feed, FeedError
from synapse_hud.core.modes import LIST as MODE_LIST
from synapse_hud.core.modes import STORE as MODES
from synapse_hud.core.modes import ModeError, Modes
from synapse_hud.core.permissions import BASE, OWNER, STRICTNESS, NotAllowed
from synapse_hud.core.renders import NotOwner, Renders
from synapse_hud.core.scene import SceneError
from synapse_hud.core.settings import Registry as SettingsRegistry
from synapse_hud.core.settings import STORE as SETTINGS
from synapse_hud.core.settings import SettingsError, shown_label
from synapse_hud.core.settings import Values as SettingsValues
from synapse_hud.core.store import NotFound, RecordInvalid, StaleRevision, StoreError, normalise
from synapse_hud.core.tree import Tree

from . import matrix as matrix_mod

PERMISSION_KIND = "kind.permission"
VIEW_ACTIONS = ("show", "hide", "open")  # Actions on what is shown; every other action runs the node's behaviour.
FIND_LIMIT = 100
RUN_FIELDS = ("run_exe", "run_args", "run_cwd", "enabled")  # A service's program and whether Synapse starts it.
LIGHTS_ARGS = {"off": "lighting_off", "brightness": "lighting_brightness", "follow": "lighting_follow"}


def fill_words(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


class Refused(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status, self.code, self.detail = status, code, detail


def _copy(value):
    return json.loads(json.dumps(value))


# What act and hide tell the caller of a press whose run failed. A run's error may name what its behaviour was set
# with, in any spelling (a service or tool name, a path, a record check quoting a value or a dict's keys whole, cut
# short, bound from a setting), and a behaviour's inputs are never shown (writeOnly: REQ-0048; errors never carry
# inputs: REQ-0052). So the caller is told these words only; the error itself goes to the element's owner in its run
# event (Runs.report).
RUN_FAILED = "the run failed; why is told only to the button's owner, as it can name what the button runs"


def _unique(items):
    out = []
    for item in items:
        if item not in out:
            out.append(item)
    return out


class Call:
    def __init__(self, caller, record, args, identity=None, token=None):
        self.caller, self.record, self.args = caller, record, args
        self.identity, self.token = identity, token  # The bridge's checked identity; the SHA-256 of the token used.
        self.grant = args.get("grant")
        self.inputs = {k: v for k, v in args.items() if k != "grant"}  # What a grant is bound to.
        self.permission = record["fields"]["permission"]


class Tools:
    def __init__(self, store, permissions, behaviours, answers=None, renders=None, cameras=None, screens=None,
                 lights=None, attention=None, providers=None, linked=None, runner=None, voice=None, modes=None,
                 scene=None, monitor=None, services=None, containers=None, apps=None):
        self.store, self.permissions, self.behaviours, self.answers = store, permissions, behaviours, answers
        self.cameras, self.screens, self.lights, self.linked = cameras, screens, lights, linked
        self.runner = runner  # The services Synapse runs (core/services_run.py): services_list, service_request.
        self.attention, self.providers = attention, providers
        if attention is not None and attention.panel_view is None:
            attention.panel_view = behaviours.view  # attention_show opens the panel in the window host's view.
        self.voice = voice  # The voice (core/voice/service.py): voice_set.
        self.modes = modes or Modes(store)  # Capture modes (core/modes.py): mode_active, modes_list, mode_request.
        self.feed = Feed(store, speak=voice.speech.request if voice is not None else None)
        self.scene = scene  # The scene's pictures (core/scene.py): scene_capture, scene_snapshot.
        self.monitor = monitor  # The window host (its monitor_listing): monitor_get; set once the host is made.
        self.renders = renders or Renders(store, behaviours)
        # Agents' containers and items (core/containers.py): container_*, item_*, events_wait, event_result.
        self.containers = containers or containers_mod.Containers(store, behaviours, services)
        self.apps = apps  # The Start menu's apps (core/apps.py Windows): dock_apps and dock_add; made when first used.
        self.tree = Tree(store)
        self.settings_values = SettingsValues(store)  # settings_get: the owner's settings with their version.
        self.capabilities = {"node.describe": self.describe, "node.find": self.find, "node.act": self.act,
                             "node.create": self.create, "node.move": self.move, "node.delete": self.delete,
                             "matrix.read": self.matrix, "ask.answer": self.ask_answer,
                             "render.make": self.render_make, "render.save": self.render_save,
                             "render.label": self.render_label, "render.comment": self.render_comment,
                             "view.hide": self.hide, "view.settings_open": self.settings_open,
                             "settings.get": self.settings_get,
                             "cameras.list": self.cameras_list, "cameras.window": self.camera_window,
                             "screens.list": self.screens_list, "screens.show": self.screen_show_request,
                             "lights.get": self.lights_get, "lights.set": self.lights_set,
                             "attention.post": self.attention_post, "attention.get": self.attention_get,
                             "attention.list": self.attention_list, "attention.withdraw": self.attention_withdraw,
                             "attention.show": self.attention_show,
                             "linked.set": self.linked_host_set,
                             "services.list": self.services_list, "services.request": self.service_request,
                             "voice.set": self.voice_set,
                             "modes.active": self.mode_active, "modes.list": self.modes_list,
                             "modes.request": self.mode_request,
                             "scene.capture": self.scene_capture, "scene.snapshot": self.scene_snapshot,
                             "docks.new": self.dock_new,
                             "monitor.get": self.monitor_get, "monitor.panel": self.monitor_panel,
                             "feed.input": self.feed_input, "feed.output": self.feed_output,
                             "feed.clear": self.feed_clear, "feed.update": self.feed_update,
                             "feed.read_input": self.feed_read_input, "feed.read_output": self.feed_read_output,
                             "feed.access": self.feed_access, "screens.layout": self.screen_layout_set,
                             "approvals.ask": self.approval_ask, "approvals.wait": self.ask_wait,
                             "approvals.redeem": self.grant_redeem, "approvals.mode_get": self.approval_mode_get,
                             "approvals.mode_request": self.approval_mode_request,
                             "containers.create": self.container_create, "containers.list": self.container_list,
                             "containers.get": self.container_get, "containers.delete": self.container_delete,
                             "items.add": self.item_add, "items.update": self.item_update,
                             "items.move": self.item_move, "items.remove": self.item_remove,
                             "events.wait": self.events_wait, "events.result": self.event_result,
                             "styles.list": self.skins_list, "styles.skin_set": self.skin_set,
                             "styles.theme_save": self.theme_save, "styles.skin_save": self.skin_save,
                             "frames.reset": self.frame_reset, "frames.set": self.frame_set,
                             "layouts.list": self.layouts_list, "layouts.save": self.layout_save,
                             "layouts.show": self.layout_show, "panels.get": self.panels_get,
                             "scene.get": self.scene_get, "scene.part": self.part_get, "docks.list": self.docks_list,
                             "docks.apps": self.dock_apps, "docks.add": self.dock_add,
                             "docks.slot_start": self.dock_slot_start, "docks.edit": self.dock_edit,
                             "overlay.on_request": self.overlay_on_request}

    # Records.

    def records(self):
        return matrix_mod.tool_records(self.store)

    def record(self, name):
        return self.records().get(name)

    def call(self, caller, name, args, identity=None, token=None):
        """identity: the checked X-Synapse-Identity the call came with; token: the SHA-256 of the token it used."""
        record = self.record(name)
        if record is None:
            raise Refused(404, "unknown_tool", f"no tool {str(name)[:64]}")
        validator = Draft202012Validator(record["fields"]["input_schema"], registry=Registry())
        errors = sorted(validator.iter_errors(args), key=lambda e: list(map(str, e.absolute_path)))
        if errors:
            where = "args" + "".join(f".{p}" for p in errors[0].absolute_path)
            raise Refused(400, "bad_args", f"{where}: {rule(errors[0])}")  # Never the value (REQ-0052).
        handler = self.capabilities.get(record["fields"]["capability"])
        if handler is None:
            raise Refused(501, "no_capability", f"{name} calls capability {record['fields']['capability']}, which "
                                                f"this build does not have")
        try:
            return handler(Call(caller, record, args, identity, token))
        except Refused:
            raise
        except NotOwner as e:
            raise Refused(403, "owner_only", str(e)) from None
        except StaleRevision as e:
            raise Refused(409, "stale", str(e)) from None
        except NotFound as e:
            raise Refused(404, "not_found", str(e)[:2000]) from None
        except (StoreError, CapabilityError, AttentionError, containers_mod.ContainerError) as e:
            raise Refused(400, "refused", str(e)[:2000]) from None

    # Permission.

    def answer(self, caller, action, node_id):
        """What the rules answer the caller for action on node_id; bypass is only a mode the caller reads, so an ask
        stays an ask."""
        return self.permissions.resolve(caller, action, node_id).answer

    def permit(self, call, nodes, actions, inputs=None, words=None, passed=None, owner_says=False):
        """None when the caller may go ahead; an ask answer to return; Refused when denied. inputs: what a grant is
        bound to, when more than the call's own inputs; words: what an ask says on the trusted surface ({what,
        where}). Each node that asks gets its own ask, in turn (Permissions.request_all). passed: a set given the
        nodes whose ask this let through, so a later check in the same call knows what the owner approved.
        owner_says: only the owner's Approve lets it through (a rule's allow asks too)."""
        decision = self.permissions.request_all(call.caller, actions, nodes, inputs or call.inputs, grant=call.grant,
                                                words=words, owner_says=owner_says)
        if passed is not None:
            passed.update(decision.passed)
        action, node_id = decision.action, decision.node_id
        if decision.answer == "deny":
            raise Refused(403, "denied", f"{call.caller} may not {action} on {node_id} "
                                         f"({'refused at ' + decision.source if decision.source else 'no rule allows it'})")
        if decision.answer == "ask":
            return {"answer": "ask", "ask_id": decision.ask_id, "action": action, "node": node_id,
                    "detail": "waiting for the owner's Approve; call again with the same inputs and the grant it gives"}
        return None

    def guard(self, caller, before, after):
        """Refuse a write by anyone but the owner that could loosen a permission or touch a principal."""
        if caller == OWNER:
            return
        for rec in (before, after):
            if rec is None:
                continue
            if rec["id"] in (BASE, PERMISSION_KIND):
                raise Refused(403, "owner_only", f"only the owner changes {rec['id']}")
            if rec["kind"] == "principal":
                raise Refused(403, "owner_only", "principals and their tokens are issued only by the owner with "
                                                  "scripts/hud_tokens.py")
            if rec["kind"] == "service" and rec["owner"] != caller:
                raise Refused(403, "owner_only", "a service record is changed or removed only by its owner")
        if before is None and after is not None and after["kind"] == "service":
            fields = after.get("fields") or {}
            if fields.get("token_secret") is not None:
                raise Refused(403, "owner_only", "only the owner names a secret for a service")
            if any(k in fields for k in RUN_FIELDS):  # Else one approved write would run a program at every start.
                raise Refused(403, "owner_only", "only the owner says how Synapse runs a service or enables it")
            if any(s["fields"].get("name") == fields.get("name") for s in self.store.nodes("service")):
                raise Refused(409, "taken", "there is a service of that name already")
        if before is not None and after is not None:
            if any(rule not in (after.get("permissions") or []) for rule in before.get("permissions") or []):
                raise Refused(403, "loosens", "an agent may add permission rules but never remove or change one")

    # Reading.

    def node(self, call, node_id):
        node = self.store.get(node_id)
        if node is None or not self.visible(call.caller, node):
            raise Refused(404, "not_found", f"no node {node_id!r}")
        return node

    def visible(self, caller, node):
        """Not inside a sealed store; a saved render, its images and the comments under it only when what the render
        shows is too."""
        if caller == OWNER:
            return True
        try:
            path = self.tree.path(node["id"])
        except StoreError:
            return False
        shows = [n for p in path if p["kind"] in ("render", "asset") for n in self.renders.shows(p["id"])]
        for node_id in [node["id"], *shows]:
            try:
                path = self.tree.path(node_id)
            except StoreError:
                return False
            if any(n["kind"] == "store" and n["fields"].get("sealed") for n in path[:-1]):
                return False
        return True

    def kind_allows(self, call, node):
        kind = self.store.kinds.by_name.get(node["kind"])
        name = call.record["fields"]["name"]
        if kind is None or name not in matrix_mod.kind_tools(kind, self.records()):
            raise Refused(400, "not_for_kind", f"{name} does not work on a {node['kind']}")
        return kind

    def shown(self, node):
        """The node as agents see it: writeOnly fields left out."""
        kind = self.store.kinds.by_name.get(node["kind"])
        props = ((kind or {}).get("fields", {}).get("schema") or {}).get("properties") or {}
        fields = {k: v for k, v in node["fields"].items() if not (props.get(k) or {}).get("writeOnly")}
        return {"id": node["id"], "kind": node["kind"], "label": node["label"], "description": node["description"],
                "parent_id": node["parent_id"], "order": node["order"], "owner": node["owner"],
                "revision": node["revision"], "fields": fields, "settings": node["settings"],
                "permissions": node["permissions"]}

    def seen(self, caller, node):
        """shown(), with a container's command or program button's does, and its behaviour's description (each names
        its tool or program), in the overlay's words that hide them for anyone but its owner and the owner (REQ-0048), as
        scene_get and part_get read it."""
        out = self.shown(node)
        hidden = None if caller in (OWNER, node["owner"]) else scene_read.hidden_does(self.store, node)
        if hidden is not None:
            if "does" in out["fields"]:
                out["fields"]["does"] = hidden
            if node["kind"] == "behaviour":
                out["description"] = hidden
        return out

    def runs_with(self, node, action):
        """(permission, nodes) for doing action on node; permission None when the node cannot do it."""
        if action in VIEW_ACTIONS:
            return f"action:{action}", [node["id"]]
        try:
            element, behaviour = self.behaviours.target(node["id"])
            cap = self.behaviours.registry.get(behaviour["fields"]["capability"])
            inputs, _, _ = self.behaviours.bind(element, behaviour["fields"].get("inputs"))
            return f"capability:{cap.name}", [element["id"], *cap.targets(inputs, element)]
        except Exception:  # noqa: BLE001 - no behaviour, or one that cannot run: the node cannot do it.
            return None, []

    def for_you(self, caller, node):
        """What caller can do on node, what needs the owner's Approve and what it cannot, from the permission data."""
        kind = self.store.kinds.by_name[node["kind"]]
        tools = self.records()
        out = {"caller": caller, "approval_mode": self.permissions.approval_mode(caller), "can": [],
               "needs_approve": [], "cannot": []}
        place = {"allow": "can", "ask": "needs_approve", "deny": "cannot"}

        def strictest(pairs):
            answers = []
            for action, node_id in pairs:
                try:
                    answers.append(self.answer(caller, action, node_id))
                except (StoreError, NotAllowed):
                    answers.append("deny")
            return max(answers, key=STRICTNESS.get)

        acting = "act" in matrix_mod.kind_tools(kind, tools)
        for name in matrix_mod.kind_tools(kind, tools):
            out[place[strictest([(tools[name]["fields"]["permission"], node["id"])])]].append(name)
        for action in [a["name"] for a in kind["fields"]["actions"]]:
            permission, nodes = self.runs_with(node, action)
            if not acting or permission is None:
                out["cannot"].append(f"act {action}")
                continue
            pairs = [(tools["act"]["fields"]["permission"], node["id"])] + [(permission, n) for n in nodes]
            out[place[strictest(pairs)]].append(f"act {action}")
        for name in [i["name"] for i in kind["fields"]["inputs"]]:
            if not acting:
                out["cannot"].append(f"act {name}")
                continue
            pairs = [(tools["act"]["fields"]["permission"], node["id"]), (f"action:{name}", node["id"])]
            out[place[strictest(pairs)]].append(f"act {name}")
        return out

    def describe(self, call):
        node = self.node(call, call.args["node"])
        kind = self.kind_allows(call, node)
        asked = self.permit(call, [node["id"]], [call.permission])
        if asked:
            return asked
        behaviour = None
        ref = node["fields"].get("behaviour")
        if isinstance(ref, str):
            found = self.store.get(ref)
            if found is not None and found["kind"] == "behaviour":  # Its shown fields: never its inputs (writeOnly).
                behaviour = {"id": found["id"], **{k: v for k, v in self.shown(found)["fields"].items()
                                                    if k in ("capability", "inputs")}}
        f = kind["fields"]
        return {"answer": "allow", "node": self.seen(call.caller, node),
                "where": [{"id": n["id"], "kind": n["kind"], "label": n["label"]}
                          for n in self.tree.path(node["id"])[:-1]],
                "holds": [{"id": c["id"], "kind": c["kind"], "label": c["label"]}
                          for c in self.store.children(node["id"]) if self.visible(call.caller, c)],
                "kind": {"name": node["kind"], "description": kind["description"], "inputs": f["inputs"],
                         "outputs": f["outputs"], "actions": f["actions"], "capabilities": f["capabilities"]},
                "settings": self.tree.settings(node["id"])["values"], "behaviour": behaviour,
                "for_you": self.for_you(call.caller, node)}

    def find(self, call):
        a = call.args
        limit = a.get("limit", FIND_LIMIT)
        if "under" in a:
            nodes = self.tree.subtree(self.node(call, a["under"])["id"])[1:]
        else:
            nodes = self.store.nodes(a.get("kind"))
        text = a.get("text", "").lower()
        found = []
        for node in nodes:
            if "kind" in a and node["kind"] != a["kind"]:
                continue
            said = self.seen(call.caller, node)["description"]  # Matched on what the caller may read, never more.
            if text and not any(text in (v or "").lower() for v in (node["id"], node["label"], said)):
                continue
            if not self.visible(call.caller, node):
                continue
            kind = self.store.kinds.by_name.get(node["kind"])
            if kind is None or "find" not in matrix_mod.kind_tools(kind, self.records()):
                continue
            if self.answer(call.caller, call.permission, node["id"]) != "allow":
                continue
            found.append({"id": node["id"], "kind": node["kind"], "label": node["label"],
                          "description": said, "parent_id": node["parent_id"]})
        return {"answer": "allow", "found": found[:limit], "more": len(found) > limit}

    def matrix(self, call):
        m = matrix_mod.matrix(self.store)
        m["for_you"] = {t["name"]: self.answer(call.caller, t["permission"], BASE) for t in m["tools"]}
        m["for_you"].update({name: answer for name, answer in self.feed.permissions_for(call.caller).items()
                             if name in m["for_you"]})
        return {"answer": "allow", **m}

    def ask_answer(self, call):
        """the owner's answer to one of the caller's own asks, from the trusted surface (core/answers.py): the grant
        comes once, with approved."""
        asked = self.permit(call, [BASE], [call.permission])
        if asked:
            return asked
        if self.answers is None:
            raise Refused(501, "no_capability", "this build has no trusted ask surface")
        return self.answers.collect(call.caller, call.args["ask_id"])

    # Approvals (core/approvals.py; Synapse_Overlay's approvals scope and approval modes): each checked as the tool's
    # permission on the permission defaults, which allow them for agents and providers.

    def _approvals(self, call):
        try:
            cfg = approvals_mod.config(self.store)
        except CapabilityError as e:
            raise Refused(501, "no_capability", str(e)) from None
        if call.caller == OWNER:  # He answers asks on the trusted surface and sets modes in Settings.
            raise Refused(400, "refused", cfg["words"]["owner_not"])
        return cfg, self.permit(call, [BASE], [call.permission])

    def approval_ask(self, call):
        """Synapse_Overlay's approval_ask: an ask on the trusted surface for one call of the caller's own tool with the
        inputs whose canonical SHA-256 it gives, in its words; the service it names is the caller's name. Its end
        comes as an ask event and as ask_wait's reply, which carries the grant once."""
        cfg, asked = self._approvals(call)
        if asked:
            return asked
        a, words, most = call.args, cfg["words"], cfg["limits"]
        name = call.caller.partition(":")[2]
        what = approvals_mod.cut(a["what"], most["what_max"])
        if a.get("detail"):
            what += "\n\n" + approvals_mod.cut(a["detail"], most["detail_max"])
        try:
            reply = self.permissions.ask_service(
                name, a["tool"], a["inputs_sha256"],
                {"what": what, "where": approvals_mod.fill(words["service_where"], service=name, tool=a["tool"])},
                timeout_s=a.get("timeout_s"), asked_by=call.caller)
        except NotAllowed as e:
            raise Refused(400, "refused", str(e)) from None
        return {"answer": "allow", "ask_id": reply["ask_id"], "status": "pending",
                "expires_in_s": reply["expires_in_s"]}

    def ask_wait(self, call):
        """Synapse_Overlay's ask_wait: the caller's own approval_ask, waiting up to timeout_s while it is pending; when
        approved, the first reply alone carries the grant and how long it lasts."""
        cfg, asked = self._approvals(call)
        if asked:
            return asked
        timeout = call.args.get("timeout_s", call.record["fields"]["input_schema"]["properties"]["timeout_s"]
                                .get("default", 0))
        try:
            out = self.permissions.ask_wait(call.caller, call.args["ask_id"], timeout)
        except NotFound:
            raise Refused(404, "not_found", approvals_mod.fill(cfg["words"]["not_yours"],
                                                               ask_id=call.args["ask_id"])) from None
        if "reason" in out:
            out["reason"] = approvals_mod.reason_words(self.store, out["reason"])
        return {"answer": "allow", **out}

    def grant_redeem(self, call):
        """Synapse_Overlay's grant_redeem: spends a grant on the caller's own call of tool with those inputs, granted
        true once; anything else is false and spends nothing. A grant that does not look like one is refused and never
        repeated."""
        _, asked = self._approvals(call)
        if asked:
            return asked
        try:
            out = self.permissions.redeem(call.caller, call.args["grant"], call.args["tool"],
                                          call.args["inputs_sha256"])
        except NotAllowed as e:
            raise Refused(400, "refused", str(e)) from None
        return {"answer": "allow", **out}

    def approval_mode_get(self, call):
        """Synapse_Overlay's approval_mode_get: the caller's approval mode and since when (ask with since null when
        never set)."""
        _, asked = self._approvals(call)
        if asked:
            return asked
        return {"answer": "allow", **self.permissions.approval_mode_info(call.caller)}

    def approval_mode_request(self, call):
        """Synapse_Overlay's approval_mode_request: ask applies at once; bypass while already on is answered as it
        stands, writing nothing; bypass otherwise is an ask on config.approvals (action:approval_mode_request) in its
        words, which only the owner's Approve lets through (never a rule's allow); with his grant it is set. The mode is
        the caller's to read: it lets none of its asks through."""
        cfg, asked = self._approvals(call)
        if asked:
            return asked
        mode, caller = call.args["mode"], call.caller
        # Bypass already on is written again by nobody, so the owner's x landing after this read stands: bypass is
        # written only after his Approve.
        if mode == "bypass" and self.permissions.approval_mode(caller) == "bypass":
            return {"answer": "allow", "status": "applied", **self.permissions.approval_mode_info(caller)}
        if mode == "bypass":
            words = cfg["words"]
            say = {"what": approvals_mod.fill(words["bypass_ask"], caller=caller), "where": words["request_where"]}
            asked = self.permit(call, [approvals_mod.CONFIG], ["action:approval_mode_request"], words=say,
                                owner_says=True)
            if asked:
                return {**asked, "status": "asked"}
        try:  # ask from anyone; bypass only here, after the owner's Approve (the grant just spent).
            self.permissions.set_approval_mode(caller, mode, OWNER if mode == "bypass" else caller, quiet=True)
        except (NotAllowed, StoreError) as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        return {"answer": "allow", "status": "applied", **self.permissions.approval_mode_info(caller)}

    # Containers and items (core/containers.py, Synapse_Overlay's hub.py): checked as the tool's permission (tool:items,
    # which the permission defaults allow for agents and providers) on the permission defaults for a new container,
    # the caller's list and its events, and on the container itself otherwise. An item that starts a program is checked
    # as tool:programs as well (Synapse_Overlay's programs scope; an ask for agents by the permission defaults), in
    # config.containers' words, the grant bound to the call's inputs.

    def _items_permit(self, call, node_id, items=(), also=()):
        actions, say = [call.permission, *also], None
        if self.containers.has_program(items):
            words = self.containers.config()["words"]
            none = words["programs_none"]  # the owner approves what runs: each line names its arguments and folder too.

            def line(a):  # One pass, so a value's own {args} or {cwd} is never filled again; the agent's text escaped,
                values = {"program": a["program"], "cwd": a.get("cwd") or none,  # so it draws no line of its own.
                          "args": json.dumps(a["args"], ensure_ascii=False) if a.get("args") else none}
                return re.sub(r"\{(program|args|cwd)\}", lambda m: containers_mod.escaped(values[m.group(1)]),
                              words["programs_line"])
            programs = [line(i["action"]) for i in items if i.get("type") == "button"
                        and (i.get("action") or {}).get("kind") == "program"]
            what = fill_words(words["programs_what"], caller=call.caller) + "\n\n" + "\n".join(programs)
            most = self.containers.config()["programs_ask_max"]
            if len(what) > most:  # Refused, never cut: the owner sees every program he approves.
                raise Refused(400, "refused", fill_words(words["programs_too_long"], max=most))
            say = {"what": what, "where": words["programs_where"]}
            actions.append("tool:programs")
        return self.permit(call, [node_id], actions, words=say)

    def _container(self, call):
        try:
            return self.containers.find(call.caller, call.args["container_id"], call.args.get("owner"))
        except containers_mod.ContainerError as e:
            raise Refused(400, "refused", str(e)) from None

    def container_create(self, call):
        a = call.args
        items = a.get("items", [])
        asked = self._items_permit(call, BASE, items)
        if asked:
            return asked
        return {"answer": "allow", **self.containers.create(call.caller, a["container_id"], a.get("container"),
                                                           items)}

    def container_list(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        return asked or {"answer": "allow", **self.containers.list(call.caller)}

    def container_get(self, call):
        node = self._container(call)
        asked = self.permit(call, [node["id"]], [call.permission])
        return asked or {"answer": "allow", **self.containers.get(call.caller, call.args["container_id"],
                                                                  call.args.get("owner"))}

    def container_delete(self, call):
        a = call.args
        node = self._container(call)
        asked = self.permit(call, [node["id"]], [call.permission])
        return asked or {"answer": "allow", **self.containers.delete(call.caller, a["container_id"],
                                                                     a["expected_version"])}

    def item_add(self, call):
        a = call.args
        node = self._container(call)
        asked = self._items_permit(call, node["id"], [a["item"]])
        return asked or {"answer": "allow", **self.containers.item_add(call.caller, a["container_id"], a["item"],
                                                                       a.get("owner"), a.get("position"))}

    def item_update(self, call):
        a = call.args
        node = self._container(call)
        asked = self._items_permit(call, node["id"], [a["item"]])
        return asked or {"answer": "allow", **self.containers.item_update(
            call.caller, a["container_id"], a["item_id"], a["expected_version"], a["item"], a.get("owner"))}

    def item_move(self, call):
        a = call.args
        node = self._container(call)
        asked = self.permit(call, [node["id"]], [call.permission])
        return asked or {"answer": "allow", **self.containers.item_move(
            call.caller, a["container_id"], a["item_id"], a["expected_version"], a["position"], a.get("owner"))}

    def item_remove(self, call):
        a = call.args
        node = self._container(call)
        asked = self.permit(call, [node["id"]], [call.permission])
        return asked or {"answer": "allow", **self.containers.item_remove(
            call.caller, a["container_id"], a["item_id"], a["expected_version"], a.get("owner"))}

    def events_wait(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        if asked:
            return asked
        timeout = call.args.get("timeout_s", call.record["fields"]["input_schema"]["properties"]["timeout_s"]
                                .get("default", 0))
        return {"answer": "allow", **self.containers.events_wait(call.caller, call.args.get("after", 0), timeout)}

    def event_result(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        return asked or {"answer": "allow", **self.containers.event_result(call.caller, call.args["seq"],
                                                                           call.args.get("offset", 0))}

    # Styles (core/themes.py; Synapse_Overlay's skins_list, skin_set, theme_save and skin_save): checked as the tool's
    # permission on the themes store (tool:describe for the list; tool:styles for the rest, an ask for agents and
    # providers by the permission defaults, so the owner allows it per agent as he grants the overlay's styles scope per
    # token). A theme or skin saved is the owner's own; an agent's never takes a built-in's id, and the trusted ask
    # surface is drawn in built-in looks only (themes.trusted_look).

    def _tool_words(self):
        try:
            return docks_mod.tool_config(self.store)["words"]
        except CapabilityError as e:
            raise Refused(501, "no_capability", str(e)) from None

    def skins_list(self, call):
        asked = self.permit(call, [themes_mod.STORE_ID], [call.permission])
        return asked or {"answer": "allow", **themes_mod.listing(self.store)}

    def skin_set(self, call):
        asked = self.permit(call, [themes_mod.STORE_ID], [call.permission])
        if asked:
            return asked
        try:
            themes_mod.use_skin(self.store, call.args["skin_id"])
        except NotFound:
            raise Refused(404, "not_found", fill_words(self._tool_words()["no_skin"],
                                                       skin_id=call.args["skin_id"])) from None
        return {"answer": "allow", "active_skin": call.args["skin_id"]}

    def _not_built_in(self, call, kind, record_id):
        if call.caller != OWNER and themes_mod.built_in(self.store, record_id):
            raise Refused(409, "built_in", fill_words(self._tool_words()["built_in"], kind=kind,
                                                      id=record_id.partition(".")[2]))

    def theme_save(self, call):
        v2, fields = themes_mod.theme_fields(_copy(call.args["theme"]))
        self._not_built_in(call, "theme", f"theme.{v2['theme_id']}")
        asked = self.permit(call, [themes_mod.STORE_ID], [call.permission])
        if asked:
            return asked
        themes_mod.save(self.store, "theme", f"theme.{v2['theme_id']}", v2["label"], fields,
                        f"The {v2['label']} theme, saved with theme_save.")
        return {"answer": "allow", "saved": v2["theme_id"], "refused": []}

    def skin_save(self, call):
        doc = _copy(call.args["skin"])
        self._not_built_in(call, "skin", f"skin.{doc['skin_id']}")
        asked = self.permit(call, [themes_mod.STORE_ID], [call.permission])
        if asked:
            return asked
        theme = self.store.get(f"theme.{doc['theme_id']}")
        if theme is None or theme["kind"] != "theme":
            raise Refused(404, "not_found", fill_words(self._tool_words()["no_theme"], theme_id=doc["theme_id"]))
        themes_mod.save(self.store, "skin", f"skin.{doc['skin_id']}", doc["label"], themes_mod.skin_fields(doc),
                        f"The {doc['label']} skin, saved with skin_save.")
        return {"answer": "allow", "saved": doc["skin_id"], "refused": []}

    # Frames and saved container layouts (core/containers.py; Synapse_Overlay's frame_set, frame_reset, layouts_list,
    # layout_save and layout_show): only the caller's own containers, checked as tool:styles (an ask for agents by the
    # defaults) on the container or on store.container_layouts; layout_save and layout_show as tool:items too, and a
    # program item as tool:programs.

    def frame_set(self, call):
        a = call.args
        node = self._container(call)
        asked = self.permit(call, [node["id"]], [call.permission])
        return asked or {"answer": "allow", **self.containers.frame_set(
            call.caller, a["container_id"], a.get("monitor"), a.get("opacity"), a.get("locked"),
            a.get("click_through"), a.get("size"))}

    def frame_reset(self, call):
        node = self._container(call)
        asked = self.permit(call, [node["id"]], [call.permission])
        return asked or {"answer": "allow", **self.containers.frame_reset(call.caller, call.args["container_id"],
                                                                          call.args.get("monitor", "*"))}

    def layouts_list(self, call):
        asked = self.permit(call, [containers_mod.LAYOUTS], [call.permission])
        return asked or {"answer": "allow", **self.containers.layouts()}

    def layout_save(self, call):
        asked = self.permit(call, [containers_mod.LAYOUTS], [call.permission, "tool:items"])
        if asked:
            return asked
        skin = themes_mod.active_skin(self.store)
        a = call.args
        return {"answer": "allow", **self.containers.layout_save(
            call.caller, a["layout_id"], a.get("label") or a["layout_id"],
            skin["id"].removeprefix("skin.") if skin else None)}

    def layout_show(self, call):
        layout_id = call.args["layout_id"]
        try:
            layout = self.containers.layout(layout_id)  # Read once: the programs asked about are the ones shown.
        except containers_mod.ContainerError as e:
            raise Refused(404, "not_found", str(e)) from None
        if call.caller not in (OWNER, layout["owner"]):  # Its buttons whole, their results to their new owner.
            raise Refused(403, "not_yours", fill_words(self._tool_words()["layout_taken"], layout_id=layout_id))
        doc = layout["fields"]
        items = [i for c in doc["containers"] for i in c["items"]]
        asked = self._items_permit(call, containers_mod.LAYOUTS, items, also=["tool:items"])
        if asked:
            return asked
        shown = self.containers.layout_show(call.caller, layout)
        missing = None
        if doc["skin_id"] is not None:
            try:
                themes_mod.use_skin(self.store, doc["skin_id"])
            except NotFound:
                missing = doc["skin_id"]  # Gone since: the skin in use stays, and the reply says so.
        skin = themes_mod.active_skin(self.store)
        return {"answer": "allow", **shown, "active_skin": skin["id"].removeprefix("skin.") if skin else None,
                "skin_missing": missing}

    # The scene as agents read it (core/scene_read.py; Synapse_Overlay's scene_get, part_get, docks_list and
    # panels_get): checked as the tool's permission (tool:describe), each dock read only where the rules allow the
    # caller that on it and it can see it; where a dock is and whether it shows come from the window host.

    def _docks_seen(self, call):
        return [d for d in self.store.children(None) if d["kind"] == "dock" and self.visible(call.caller, d)
                and self.answer(call.caller, call.permission, d["id"]) == "allow"]

    def scene_get(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        return asked or {"answer": "allow", **scene_read.scene(self.store, self._docks_seen(call), self.monitor,
                                                               self.behaviours.view)}

    def part_get(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        if asked:
            return asked
        key, words = call.args["key"], self._tool_words()
        node = scene_read.find(self.store, key, self._docks_seen(call))
        if node is None:
            raise Refused(404, "not_found", fill_words(words["no_part"], key=key))
        out = scene_read.part(self.store, node, self.monitor)
        if "item_id" in call.args:
            out["items"] = [i for i in out["items"] if i["id"] == call.args["item_id"]]
            if not out["items"]:
                raise Refused(404, "not_found", fill_words(words["no_item"], item_id=call.args["item_id"], key=key))
        return {"answer": "allow", **out}

    def panels_get(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        return asked or {"answer": "allow", **scene_read.panels(self.store, self._docks_seen(call))}

    # the owner's docks (core/docks.py; Synapse_Overlay's docks_list, dock_apps, dock_add, dock_slot_start and dock_edit):
    # the reads at once; dock_add and dock_edit change his setup, so each is an ask (owner_says: only his Approve lets
    # it through) as action:dock_add or action:dock_edit on the dock, in config.agent_tools' words, and with his grant
    # it is done as his own click on the dock's menu does it. dock_slot_start runs the slot as the caller, as act does
    # (capability:program.start, an ask for agents by the permission defaults).

    def docks_list(self, call):
        asked = self.permit(call, [BASE], [call.permission])
        if asked:
            return asked
        shown = (lambda d: self.monitor.part_state(d)["visible"]) if self.monitor is not None else None
        return {"answer": "allow", **docks_mod.listing(self.store, self.behaviours, shown)}

    def _start_apps(self):
        if self.apps is None:
            self.apps = apps_mod.Windows()
        try:
            return self.apps.start_apps()
        except (apps_mod.AppsError, OSError) as e:
            raise Refused(409, "refused", str(e)[:600]) from None

    def dock_apps(self, call):
        asked = self.permit(call, [docks_mod.TOOL_CONFIG], [call.permission])
        if asked:
            return asked
        search = (call.args.get("search") or "").lower()
        return {"answer": "allow", "apps": [{"id": a["id"], "name": a["name"]} for a in self._start_apps()
                                            if search in a["name"].lower()]}

    def dock_add(self, call):
        a, words = call.args, self._tool_words()
        dock = docks_mod.find_dock(self.store, a["dock"])
        if self.tree.locked(dock["id"]):
            raise Refused(409, "locked", words["locked"])
        room, full = self.tree.room(dock["id"])
        if room == 0:
            raise Refused(409, "full", full)
        app = next((x for x in self._start_apps() if x["id"] == a["app_id"]), None)
        if app is None:
            raise Refused(404, "not_found", words["no_app"])
        if apps_mod._key(app) in apps_mod._held(self.store, dock["id"]):
            return {"answer": "allow", "status": "unchanged"}
        say = {"what": fill_words(words["ask_title"], caller=call.caller),  # Who asks, as every ask names it.
               "where": fill_words(words["dock_add"], app=app["name"], dock=dock["label"])}
        asked = self.permit(call, [dock["id"]], ["action:dock_add", call.permission], words=say, owner_says=True)
        if asked:
            return {**asked, "status": "asked"}
        entry = docks_mod.entry(self.store, dock["id"], docks_mod.tool_config(self.store)["dock_entries"]["add"])
        run = self.behaviours.run(OWNER, entry["id"], subject=dock["id"], choice=app["id"])  # His Approve: his Add.
        return {"answer": "allow", "status": "done", "dock": dock["id"], "app_id": app["id"], "run": run["state"]}

    def dock_slot_start(self, call):
        dock, slot = docks_mod.find_slot(self.store, self.behaviours, call.args["dock"], call.args["slot"])
        asked = self.permit(call, [slot["id"]], [call.permission])
        if asked:
            return asked
        run = self.behaviours.run(call.caller, slot["id"], grant=call.grant)
        if run["state"] == "waiting":
            return {"answer": "ask", "ask_id": run["ask_id"], "run": run,
                    "detail": "waiting for the owner's Approve; call again with the same inputs and the grant it gives"}
        return {"answer": "allow", "status": "failed" if run["state"] == "failed" else "running"}

    def dock_edit(self, call):
        a, words = call.args, self._tool_words()
        op, label = a["op"], a.get("label")
        dock = docks_mod.find_dock(self.store, a["dock"])
        if op == "rename" and label is None:
            raise Refused(400, "refused", words["rename_label"])
        if op != "rename" and label is not None:
            raise Refused(400, "refused", words["label_rename_only"])
        locked = self.tree.locked(dock["id"])
        if (op == "lock" and locked) or (op == "unlock" and not locked) or (
                op == "rename" and label.strip() and dock["label"] == label.strip()):
            return {"answer": "allow", "status": "unchanged"}
        if op == "remove" and locked:
            raise Refused(409, "locked", words["locked_remove"])
        key = "dock_unlabel" if op == "rename" and not label.strip() else f"dock_{op}"
        n = len(docks_mod.slots(self.store, dock["id"]))
        title = fill_words(words["ask_title"], caller=call.caller)  # Who asks; the agent's label under it, in what.
        say = {"what": title + "\n\n" + containers_mod.escaped(label.strip()) if op == "rename" and label.strip()
               else title,
               "where": fill_words(words[key], dock=dock["label"], n=n)}  # His own words, never the agent's label.
        asked = self.permit(call, [dock["id"]], ["action:dock_edit", call.permission], words=say, owner_says=True)
        if asked:
            return {**asked, "status": "asked"}
        entries = docks_mod.tool_config(self.store)["dock_entries"]
        if op in ("lock", "unlock"):
            settings = _copy(dock["settings"])
            settings["frame"] = {**(settings.get("frame") or {}), "locked": op == "lock"}
            self.store.update(dock["id"], {"settings": settings}, dock["revision"])
            return {"answer": "allow", "status": "done", "dock": dock["id"], "op": op}
        entry = docks_mod.entry(self.store, dock["id"], entries[op])
        if entry is None:
            raise Refused(409, "refused", fill_words(words["not_a_dock"], dock=dock["id"]))
        given = {"label": label} if op == "rename" else None
        run = self.behaviours.run(OWNER, entry["id"], subject=dock["id"], given=given)  # His Approve: his click.
        if run["state"] == "failed":
            raise Refused(409, "refused", RUN_FAILED)
        return {"answer": "allow", "status": "done", "dock": dock["id"], "op": op}

    def overlay_on_request(self, call):
        """Synapse_Overlay's overlay_on_request: the owner's Overlay on switch, unchanged when already so; otherwise an ask
        (owner_says) as action:overlay_on_request on its settings record, in config.agent_tools' words; with his
        grant it is set as his own switch sets it (the settings registry)."""
        registry, words, on = SettingsRegistry(self.store), self._tool_words(), call.args["on"]
        record = registry.by_path("overlay_on")
        if record is None:
            raise Refused(501, "no_capability", "there is no Overlay on setting")
        if bool(registry.look().get("overlay_on", True)) == on:
            return {"answer": "allow", "status": "unchanged", "on": on}
        say = {"what": fill_words(words["ask_title"], caller=call.caller),
               "where": words["overlay_on" if on else "overlay_off"]}
        asked = self.permit(call, [record["id"]], ["action:overlay_on_request", call.permission], words=say,
                            owner_says=True)
        if asked:
            return {**asked, "status": "asked"}
        try:
            registry.apply(record["id"], {"op": "set", "value": on})
        except SettingsError as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        return {"answer": "allow", "status": "done", "on": on}

    # Attention items (core/attention.py): the caller's own only.

    def _attention(self, call):
        if self.attention is None:
            raise Refused(501, "no_capability", "this build has no attention items")
        return self.permit(call, [ATTENTION], [call.permission])

    def attention_post(self, call):
        asked = self._attention(call)
        if asked:
            return asked
        reply = None
        identity = call.identity or {}
        if identity.get("provider") and identity.get("target"):  # Where the answer line goes: the caller's own claim.
            title = self.providers.title(identity["provider"], identity["target"]) if self.providers else None
            reply = {"provider": identity["provider"], "target": identity["target"], "title": title}
        return {"answer": "allow", **self.attention.post(call.caller, call.args, reply=reply,
                                                         token=call.token if reply else None)}

    def attention_get(self, call):
        asked = self._attention(call)
        if asked:
            return asked
        wait = min(call.args.get("wait_s", 0), self.attention.limits()["wait_max_s"])
        return {"answer": "allow", **self.attention.get(call.caller, call.args["id"], wait)}

    def attention_list(self, call):
        asked = self._attention(call)
        if asked:
            return asked
        return {"answer": "allow", **self.attention.list(call.caller, call.args.get("status"))}

    def _feed_post(self, call, stream):
        # The published schemas define the accepted fields even when new tool records name these capabilities.
        if call.record["id"] != f"tool.{stream}_post":
            raise Refused(403, "denied", "use the published Feed posting tool")
        try:
            return self.feed.post(stream, call.caller, call.args)
        except FeedError as error:
            raise Refused(error.status, error.code, str(error)) from None

    def feed_input(self, call):
        return self._feed_post(call, "input")

    def feed_output(self, call):
        return self._feed_post(call, "output")

    def _feed(self, call, name):
        if call.record["id"] != f"tool.{name}":
            raise Refused(403, "denied", "use the published Feed tool")

    def feed_update(self, call):
        """io_update: the caller's own partial entry, checked as a post on its stream (Synapse_Overlay io_update)."""
        self._feed(call, "io_update")
        fields = {k: v for k, v in call.args.items() if k != "id"}
        try:
            return self.feed.update(call.caller, call.args["id"], fields)
        except FeedError as error:
            raise Refused(error.status, error.code, str(error)) from None

    def _feed_read(self, call, stream):
        self._feed(call, f"{stream}_read")
        a = call.args
        try:
            return self.feed.read(stream, call.caller, a.get("after", 0), a.get("from"), a.get("kind"),
                                  a.get("conversation"), a.get("timeout_s", 0))
        except FeedError as error:
            raise Refused(error.status, error.code, str(error)) from None

    def feed_read_input(self, call):
        return self._feed_read(call, "input")

    def feed_read_output(self, call):
        return self._feed_read(call, "output")

    def feed_access(self, call):
        """io_access_request (Synapse_Overlay agent_tools.py io_access_request): unchanged when the caller's io_grants
        row already allows it all; otherwise always an ask on the trusted surface in config.feed's words (an allow rule
        never lets it through: only his Approve does), the grant bound to the request and the row as the owner read it,
        so a row changed since asks again. With his grant the row is added or widened (never narrowed) and dated."""
        self._feed(call, "io_access_request")
        cfg = feed_views.config(self.store)
        if cfg is None:
            raise Refused(501, "no_capability", "the Feed's config record is not here")
        words, kinds = cfg["words"], self.feed._kinds()
        request = {**{a: call.inputs.get(a) is True for a in feed_mod.ACTIONS},
                   "kinds": list(call.inputs.get("kinds") or ()), "own_only": call.inputs.get("own_only") is True}
        if not any(request[a] for a in feed_mod.ACTIONS):
            raise Refused(400, "refused", words["name_one"])
        node = self.store.get(cfg["settings"]["grants"])
        if node is None:
            raise Refused(501, "no_capability", "there is no Feed grants setting")
        asked = feed_mod.grant_of(self.feed._values()["io_grants"], call.caller)
        if feed_mod.widen(asked, call.caller, request, kinds) is None:
            return {"answer": "allow", "status": "unchanged", "principal": call.caller}
        where = feed_mod.ask_words(call.caller, request, asked, words, kinds)
        if call.inputs.get("why"):
            where += feed_views.fill(words["why"], why=call.inputs["why"])
        say = {"what": words["ask_title"], "where": where[:600]}
        bound = {**call.inputs, "row": asked}  # A grant for this row as it was; changed since, a new ask.
        waiting = self.permit(call, [node["id"]], [call.permission, "action:io_access_request"], inputs=bound,
                              words=say, owner_says=True)
        if waiting:
            return waiting
        from datetime import datetime
        with self.store.lock:
            rows = [dict(r) for r in self.feed._values()["io_grants"]]
            old = feed_mod.grant_of(rows, call.caller)
            if old != asked:
                raise Refused(409, "refused", f"{call.caller}'s io_grants row changed since it asked; nothing "
                                              "changed: ask again")
            new = feed_mod.widen(old, call.caller, request, kinds)
            new["granted"] = datetime.fromtimestamp(self.feed.clock()).strftime("%Y-%m-%d")
            if old is None:
                rows.append(new)
            else:
                rows[rows.index(old)] = new
            try:
                SettingsRegistry(self.store)._write(node, rows)
            except SettingsError as e:
                raise Refused(409, "refused", str(e)[:600]) from None
        return {"answer": "allow", "status": "done", "principal": call.caller,
                **{k: new[k] for k in (*feed_mod.ACTIONS, "kinds", "own_only", "granted")}}

    def feed_clear(self, call):
        # Only the caller's own entries go (Training_Assistant's owner-run clear calls it as its last step).
        if call.record["id"] != "tool.feed_clear":
            raise Refused(403, "denied", "use the published Feed clear tool")
        return self.feed.clear(call.caller)

    def attention_withdraw(self, call):
        asked = self._attention(call)
        if asked:
            return asked
        return {"answer": "allow", **self.attention.withdraw(call.caller, call.args["id"])}

    def attention_show(self, call):
        asked = self._attention(call)
        if asked:
            return asked
        a = call.args
        return {"answer": "allow", **self.attention.show(call.caller, a["id"], a.get("bell"), a.get("monitor"),
                                                         a.get("open", False))}

    # Acting and writing.

    def act(self, call):
        a = call.args
        node = self.node(call, a["node"])
        kind = self.kind_allows(call, node)
        if "input" in a:
            spec = next((i for i in kind["fields"]["inputs"] if i["name"] == a["input"]), None)
            if spec is None:
                raise Refused(400, "no_input", f"a {node['kind']} has no input {a['input']}")
            errors = list(self.store.kinds._validator(spec["schema"]).iter_errors(a["value"]))
            if errors:
                where = "args.value" + "".join(f".{p}" for p in errors[0].absolute_path)
                raise Refused(400, "bad_args", f"{where}: {rule(errors[0])}")
            after = {**node, "fields": {**node["fields"], a["input"]: _copy(a["value"])}}
            errors = self.store.kinds.errors(after, quote=False)  # The field may be stricter than the input.
            if errors:
                raise RecordInvalid(errors)
            self.guard(call.caller, node, after)
            asked = self.permit(call, [node["id"]], [call.permission, f"action:{a['input']}"])
            if asked:
                return asked
            done = self.store.update(node["id"], {"fields": after["fields"]}, node["revision"])
            return {"answer": "allow", "node": node["id"], "set": {a["input"]: a["value"]},
                    "revision": done["revision"]}
        action = a["action"]
        if action not in [x["name"] for x in kind["fields"]["actions"]]:
            raise Refused(400, "no_action", f"a {node['kind']} has no action {action}")
        if action in VIEW_ACTIONS:
            asked = self.permit(call, [node["id"]], [call.permission, f"action:{action}"])
            if asked:
                return asked
            if action == "open":
                self.behaviours.view.open(node["id"], beside=node["id"])
            else:
                self.behaviours.view.show([node["id"]], action)
            return {"answer": "allow", "node": node["id"], "done": action}
        element, behaviour = self.behaviours.target(node["id"])
        if call.caller != OWNER and behaviour["fields"].get("capability") == "setting.change":
            inputs, _, _ = self.behaviours.bind(element, behaviour["fields"].get("inputs"))
            target = self.store.get(inputs.get("target") or element["id"])
            self.guard(call.caller, target, target)
        asked = self.permit(call, [node["id"]], [call.permission])
        if asked:
            return asked
        run = self.behaviours.run(call.caller, node["id"], grant=call.grant)
        if run["state"] == "waiting" and run.get("asks") != "service":  # A tool's own ask: the run goes on itself.
            return {"answer": "ask", "ask_id": run["ask_id"], "run": run,
                    "detail": "waiting for the owner's Approve; call again with the same inputs and the grant it gives"}
        if run["state"] == "failed":
            raise Refused(400, "run_failed", RUN_FAILED)
        return {"answer": "allow", "run": run}

    def hide(self, call):
        """Hide everything set to hidden rather than flipped (Synapse_Overlay's overlay_hide): the Hide everything key's
        own behaviour runs with its mode set, checked as a press of that key; while an agent hid them, docks kept above
        and the ask surface stay shown."""
        keys = [n["id"] for n in self.store.nodes("button") if (b := self.store.get(n["fields"].get("behaviour") or ""))
                and b["kind"] == "behaviour" and b["fields"].get("capability") == "hide_everything"]
        if not keys:
            raise Refused(404, "not_found", "there is no Hide everything key")
        asked = self.permit(call, keys[:1], [call.permission])
        if asked:
            return asked
        run = self.behaviours.run(call.caller, keys[0], grant=call.grant,
                                  given={"mode": "hide" if call.args["hidden"] else "show"})
        if run["state"] == "waiting":
            return {"answer": "ask", "ask_id": run["ask_id"], "run": run,
                    "detail": "waiting for the owner's Approve; call again with the same inputs and the grant it gives"}
        if run["state"] == "failed":
            raise Refused(400, "run_failed", RUN_FAILED)
        return {"answer": "allow", "run": run}

    def settings_open(self, call):
        """Open the settings window with a group shown (Synapse_Overlay's settings_open and cog.open_at): checked as
        opening that window; nothing is stored and no value changes."""
        group = call.args["group"]
        if group not in {g["id"].removeprefix("settings.") for g in SettingsRegistry(self.store).groups()}:
            raise Refused(404, "not_found", f"no settings group {group[:40]}")
        views = self.store.nodes("settings_view")
        if not views:
            raise Refused(404, "not_found", "there is no settings window")
        dock = views[0]["parent_id"]
        asked = self.permit(call, [dock], [call.permission, "action:open"])
        if asked:
            return asked
        self.behaviours.view.open(dock, beside=dock, focus=f"settings.{group}")
        return {"answer": "allow", "node": dock, "done": "open"}

    def settings_get(self, call):
        """the owner's settings from the registry with their version, never a secret (Synapse_Overlay's settings_get,
        docs/reference/overlay-buttons/settings-get.md); with after_version it waits up to timeout_s for the version
        to pass that one. Read-only. Checked as the tool's permission on store.settings, each setting read and each
        node its value is read from, strictest wins. A setting whose value sits where the caller cannot see is left
        out, as one Synapse cannot draw is."""
        values = self.settings_values
        known = {k: s for k, s in values.settings().items()
                 if all(self.visible(call.caller, n) for n in self._nodes_of(values, s))}
        keys = call.args.get("keys")
        if keys is None:
            keys = [k for k, s in known.items() if values.readable(s)]
        for key in keys:
            if key not in known:
                raise Refused(404, "not_found", f"no setting {key}")
            if known[key]["fields"].get("secret"):
                raise Refused(403, "secret", f"{key} is a secret: secrets are never returned")
            problem = values.registry.problem(known[key])
            if problem is not None:
                raise Refused(409, "refused", f"{key}: {problem}"[:600])
        def nodes():
            return _unique([SETTINGS, *(n for k in keys for n in [known[k]["id"], *values.nodes(known[k])])])

        # Each node that asks gets its own ask, in turn; let_through is what the owner's Approves covered for this call,
        # as the permit itself let it through (issue 280), never the rules read again apart from it.
        let_through = set()
        asked = self.permit(call, nodes(), [call.permission], passed=let_through)
        if asked:
            return asked
        timeout = call.args.get("timeout_s", call.record["fields"]["input_schema"]["properties"]["timeout_s"]
                                .get("default", 0))
        after = call.args.get("after_version")
        got = values.get(keys, after, timeout)
        # Checked again on the nodes the values were read from (a setting moved to another node while it waited, a
        # list's new records): one now out of sight is no setting, a deny refuses, and an ask this call was not let
        # through opens one, so nothing is read unchecked or unapproved.
        read_from = got.pop("nodes")
        for key, ids in read_from.items():
            if not all((n := self.store.get(i)) is not None and self.visible(call.caller, n) for i in ids):
                raise Refused(404, "not_found", f"no setting {key}")
        tighter = [n for n in _unique([SETTINGS, *(i for k, ids in read_from.items() for i in [known[k]["id"], *ids])])
                   if (a := self.answer(call.caller, call.permission, n)) == "deny"
                   or (a == "ask" and n not in let_through)]
        asked = self.permit(call, tighter, [call.permission]) if tighter else None
        if asked:
            return asked
        return {"answer": "allow", **got}

    def _modes_node(self):
        if self.store.get(MODES) is None:
            raise Refused(404, "not_found", f"there is no {MODES}")
        return MODES

    def mode_active(self, call):
        """Synapse_Overlay's mode_active (REQ-0046): the active mode with its version; with after_version it waits up to
        timeout_s for the version to pass that one. Checked as the tool's permission on store.modes."""
        asked = self.permit(call, [self._modes_node()], [call.permission])
        if asked:
            return asked
        timeout = call.args.get("timeout_s", call.record["fields"]["input_schema"]["properties"]["timeout_s"]
                                .get("default", 0))
        try:
            return {"answer": "allow", **self.modes.active(call.args.get("after_version"), timeout)}
        except ModeError as e:
            raise Refused(409, "refused", str(e)[:600]) from None

    def modes_list(self, call):
        """Synapse_Overlay's modes_list (REQ-0046): checked as the tool's permission on store.modes."""
        asked = self.permit(call, [self._modes_node()], [call.permission])
        if asked:
            return asked
        try:
            return {"answer": "allow", **self.modes.listing()}
        except ModeError as e:
            raise Refused(409, "refused", str(e)[:600]) from None

    def mode_request(self, call):
        """Synapse_Overlay's mode_request (REQ-0046): a switch adding nothing applies at once; anything else is
        checked as action:mode_request on the modes' list (an ask for agents by the permission defaults), in the
        mode's words, the grant bound to what the ask names (for a switch, the captures it turns on and the keep rules
        it adds; for a hide or delete, the mode as it is now), so with the grant the change is made only when it still
        adds nothing beyond that. Agents never approve, lock, unlock, rename or switch the override."""
        node = self._modes_node()
        asked = self.permit(call, [node], [call.permission])
        if asked:
            return asked
        act, mode_id = call.args["act"], call.args["mode_id"]
        try:
            words, named = self.modes.request(act, mode_id)
            if words is None:
                return {"answer": "allow", "status": "applied", **self.modes.active()}
            list_node = MODE_LIST if self.store.get(MODE_LIST) is not None else node
            asked = self.permit(call, [list_node], ["action:mode_request"], inputs={**call.inputs, "named": named},
                                words=words)
            if asked:
                return asked
            done = self.modes.grant_apply(act, mode_id, named)
        except ModeError as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        status = done.pop("result")
        return {"answer": "allow", "status": status, **done}

    def _nodes_of(self, values, setting):
        """The nodes a setting's value is read from, as records (a missing one is left to Registry.problem)."""
        return [n for n in (self.store.get(i) for i in values.nodes(setting)) if n is not None]

    def _camera_list(self):
        """The cameras and the camera list node their rules sit on; Refused when this build runs no cameras."""
        node = self.cameras.holder() if self.cameras is not None else None
        if node is None:
            raise Refused(501, "no_capability", "this build runs no cameras")
        return self.cameras, node

    def cameras_list(self, call):
        """Each camera (id, name, kind, position, here, window, on), the pick and the camera shown (Synapse_Overlay's
        cameras_list): checked as the tool's permission on the camera list."""
        cameras, node = self._camera_list()
        asked = self.permit(call, [node["id"]], [call.permission])
        if asked:
            return asked
        return {"answer": "allow", **cameras.listing()}

    def camera_window(self, call):
        """A camera's own window, as Synapse_Overlay's camera_window: already so answers unchanged; stop and close at
        once; open and start (each turns the camera on whatever the mode) checked as action:camera_<act> on the camera
        list, which the permission defaults leave an ask for agents, in the list's own words."""
        cameras, node = self._camera_list()
        camera_id, act = call.args["camera_id"], call.args["act"]
        try:
            state = cameras.window_of(camera_id)
        except CameraError as e:
            raise Refused(404, "not_found", str(e)) from None
        if {"open": state == "running", "start": state == "running", "stop": state == "stopped",
                "close": state is None}[act]:
            return {"answer": "allow", "status": "unchanged", "window": state}
        name, words = cameras.name_of(camera_id), node["fields"]["words"]
        if act == "start" and state is None:
            raise Refused(409, "refused", fill_words(words["no_window"], name=name))
        if act == "open" and not cameras.here(camera_id):
            raise Refused(409, "refused", fill_words(words["disconnected_agent"], name=name))
        say = {"what": words["ask_title"], "where": fill_words(words["ask_" + act], name=name)}             if act in ("open", "start") else None
        asked = self.permit(call, [node["id"]], [call.permission, f"action:camera_{act}"], words=say)
        if asked:
            return asked
        try:
            window = cameras.window_act(camera_id, act)
        except CameraError as e:
            raise Refused(409, "refused", str(e)) from None
        return {"answer": "allow", "status": "done", "camera_id": camera_id, "window": window}

    def _monitor_view(self):
        """The stack monitor panel's view node; Refused when there is none."""
        views = self.store.nodes("monitor_view")
        if not views:
            raise Refused(404, "not_found", "there is no stack monitor panel")
        return views[0]

    def monitor_get(self, call):
        """What the stack monitor last read and each linked host (Synapse_Overlay's monitor_get, core/monitor.py
        listing): checked as the tool's permission on the panel's view. It reads no source itself."""
        view = self._monitor_view()
        asked = self.permit(call, [view["id"]], [call.permission])
        if asked:
            return asked
        if self.monitor is None:
            raise Refused(501, "no_capability", view["fields"]["words"]["not_available"])
        return {"answer": "allow", **self.monitor.monitor_listing()}

    def monitor_panel(self, call):
        """Open or shut the stack monitor panel at once as the control dock's Stack monitor key does (Synapse_Overlay's
        monitor_panel, no ask; nothing is stored): already so answers unchanged; otherwise checked as the tool's
        permission and action:monitor_panel on the panel's dock, which the permission defaults allow for agents and
        providers, then opened beside the key that opens it, or shut."""
        dock = self._monitor_view()["parent_id"]
        view, want = self.behaviours.view, call.args["open"]
        if view.is_open(dock) == want:
            return {"answer": "allow", "status": "unchanged", "open": want}
        asked = self.permit(call, [dock], [call.permission, "action:monitor_panel"])
        if asked:
            return asked
        if want:
            key = next((n["id"] for n in self.store.nodes("button")
                        if (b := self.store.get(n["fields"].get("behaviour") or "")) and b["kind"] == "behaviour"
                        and b["fields"].get("capability") == "open"
                        and (b["fields"].get("inputs") or {}).get("target") == dock), dock)
            view.open(dock, beside=key)
        else:
            view.close(dock)
        return {"answer": "allow", "status": "done", "open": view.is_open(dock)}

    def _screen_list(self):
        """The screens and the screen list node their rules sit on; Refused when this build runs no screens."""
        node = self.screens.holder() if self.screens is not None else None
        if node is None:
            raise Refused(501, "no_capability", "this build runs no screens")
        return self.screens, node

    def screens_list(self, call):
        """Each screen the owner has (name, serial, connected, text size, tilt, its six show switches), as
        Synapse_Overlay's screens_list: checked as the tool's permission on the screen list."""
        screens, node = self._screen_list()
        asked = self.permit(call, [node["id"]], [call.permission])
        if asked:
            return asked
        return {"answer": "allow", **screens.listing()}

    def screen_show_request(self, call):
        """One of a screen's six show switches, as Synapse_Overlay's screen_show_request: already so answers unchanged;
        otherwise checked as action:screen_show on the screen list, which the permission defaults leave an ask for
        agents, in the list's own words ("Show <Field> on <screen>?"). No tool sets Full screen."""
        screens, node = self._screen_list()
        screen, field, on = call.args["screen"], call.args["field"], call.args["on"]
        words = node["fields"]["words"]
        row = screens.row_named(screen)
        if row is None:
            raise Refused(404, "not_found", fill_words(words["no_screen"], screen=str(screen)[:40]))
        key = f"show_{field}"
        if bool(row.get(key)) == on:
            return {"answer": "allow", "status": "unchanged", "screen": screen, "field": field, "on": on}
        title = field.capitalize()
        say = {"what": words["ask_title"],
               "where": fill_words(words["ask_on" if on else "ask_off"], field=title, screen=screen)}
        asked = self.permit(call, [node["id"]], [call.permission, "action:screen_show"], words=say)
        if asked:
            return asked
        try:
            screens.set_switch(node, screen, key, on)
        except ScreenError as e:
            raise Refused(409, "refused", str(e)) from None
        return {"answer": "allow", "status": "done", "screen": screen, "field": field, "on": on}

    def screen_layout_set(self, call):
        """A screen's Feed layout at once, as Settings' Screen layouts pick (Synapse_Overlay's screen_layout_set):
        already so answers unchanged; otherwise checked as the tool's permission and action:screen_layout_set on the
        screen list, which the permission defaults allow for agents and providers."""
        screens, node = self._screen_list()
        screen, layout = call.args["screen"], call.args["layout"]
        words = node["fields"]["words"]
        row = screens.row_named(screen)
        if row is None:
            raise Refused(404, "not_found", fill_words(words["no_screen"], screen=str(screen)[:40]))
        if row.get("io_layout") == layout:
            return {"answer": "allow", "status": "unchanged", "screen": screen, "layout": layout}
        asked = self.permit(call, [node["id"]], [call.permission, "action:screen_layout_set"])
        if asked:
            return asked
        try:
            screens.set_layout(screen, layout)
        except ScreenError as e:
            raise Refused(409, "refused", str(e)) from None
        return {"answer": "allow", "status": "done", "screen": screen, "layout": layout}

    def linked_host_set(self, call):
        """Synapse_Overlay's linked_host_set (agent_tools.py:135-166): asks the owner to add or update his Linked hosts row
        and run its Set up, checked as action:linked_host_set on config.linked_hosts, which the permission defaults
        leave an ask for agents, in the record's words. With his grant the row is added, updated or left as it is (every
        check the settings registry's), then its Set up runs as the row's own control. No token is taken or given."""
        linked = self.linked
        node = self.store.get("config.linked_hosts")
        if linked is None or node is None or node["kind"] != "linked_hosts":
            raise Refused(501, "no_capability", "linked hosts are not available in this service")
        words, setting_id = node["fields"]["words"], node["fields"]["setting"]
        fields = {k: call.args[k] for k in ("name", "ssh_target", "agent_port")}
        old = next((r for r in linked.rows() if r.get("name") == fields["name"]), None)
        key = "ask_link" if old is None else "ask_change" if any(old.get(k) != v for k, v in fields.items()) \
            else "ask_again"
        say = {"what": words["ask_title"], "where": fill_words(words[key], **fields)}
        asked = self.permit(call, [node["id"]], [call.permission, "action:linked_host_set"], words=say)
        if asked:
            return asked
        registry = SettingsRegistry(self.store)
        rows = linked.rows()
        index = next((n for n, r in enumerate(rows) if r.get("name") == fields["name"]), None)
        try:
            if index is None:
                registry.apply(setting_id, {"op": "add", "fields": fields})
                row = "added"
            elif any(rows[index].get(k) != v for k, v in fields.items()):
                registry.apply(setting_id, {"op": "edit", "row": index, "label": shown_label(fields["name"]),
                                            "fields": fields})
                row = "updated"
            else:
                row = "unchanged"
            index = [r.get("name") for r in linked.rows()].index(fields["name"])
            outcome = linked.act(index, shown_label(fields["name"]), "setup")
        except (SettingsError, ValueError) as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        return {"answer": "allow", "status": "done", "row": row, "outcome": outcome, "host": fields["name"]}

    def _service_list(self):
        """The runner and the Services panel's list, whose rules the services tools are checked on; Refused when this
        build runs no services."""
        node = self.runner.service_list() if self.runner is not None else None
        if node is None:
            spoken = next(iter(self.store.nodes("service_list")), None)
            raise Refused(501, "no_capability", spoken["fields"]["words"]["unavailable"] if spoken else "")
        return self.runner, node

    def services_list(self, call):
        """Synapse_Overlay's services_list: checked as the tool's permission on the Services panel's list."""
        runner, node = self._service_list()
        asked = self.permit(call, [node["id"]], [call.permission])
        if asked:
            return asked
        return {"answer": "allow", **runner.listing()}

    def service_request(self, call):
        """Synapse_Overlay's service_request (agent_tools.py:323-329, services_run.py:271-338): unchanged when already
        so; otherwise checked as action:service_request on the Services panel's list, which the permission defaults
        leave an ask for agents, in its words, the grant bound to the service as it is now (its program and tools).
        With the grant the act must still be offered; then it is done as the owner's control does it."""
        runner, node = self._service_list()
        name, act = call.args["name"], call.args["act"]
        try:
            asked = runner.request(name, act)
        except CapabilityError as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        if asked is None:
            return {"answer": "allow", "status": "unchanged", "service": name, "act": act}
        words, rid = asked
        rec = self.store.get(rid)
        # Security: the grant covers the service as the owner read it (what it runs and which of its tools are called).
        bound = {**call.inputs, "service": [rid, *(rec["fields"].get(k) for k in (
            "run_exe", "run_args", "run_cwd", "stop_tool", "restart_tool", "unload_tool"))]}
        asked = self.permit(call, [node["id"]], [call.permission, "action:service_request"], inputs=bound,
                            words=words)
        if asked:
            return asked
        try:
            done = runner.apply(rid, act)
        except CapabilityError as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        return {"answer": "allow", "status": "done", **done}

    def dock_new(self, call):
        """Synapse_Overlay's dock_new (agent_tools.py:237-241): a new dock of the owner's, empty or of his most used apps,
        never a scripts dock (config.new_dock says which lines agents may ask for). Always an ask, checked as
        action:dock_new on config.new_dock (the permission defaults leave it an ask for agents), in that record's words;
        with the grant the dock is made as the Docks menu's Make makes it (core/docks.py make)."""
        kind = call.args.get("kind", "empty")
        try:
            settings = docks_mod.settings_of(self.store)
            line = docks_mod.spec(self.store, kind)
        except CapabilityError as e:
            raise Refused(404, "not_found", str(e)[:600]) from None
        if not line.get("agents"):
            raise Refused(403, "refused", f"agents may not ask for a new {kind} dock")
        say = {"what": settings["ask_title"], "where": line.get("ask") or settings["ask_title"]}
        asked = self.permit(call, [docks_mod.CONFIG], [call.permission, "action:dock_new"],
                            inputs={**call.inputs, "kind": kind}, words=say)
        if asked:
            return asked
        try:
            done = docks_mod.make(self.store, self.behaviours, kind, call.caller)
        except CapabilityError as e:
            raise Refused(409, "refused", str(e)[:600]) from None
        return {"answer": "allow", "status": "done", **{k: done[k] for k in ("dock", "label", "number")}}

    def _light_list(self):
        """The light list node the lighting settings and their rules sit on; Refused when there is none."""
        node = lights_mod.holder(self.store)
        if node is None:
            raise Refused(501, "no_capability", "the lights are not set up")
        return node

    def lights_get(self, call):
        """follow, off, brightness and each device with its status (Synapse_Overlay's lights_get): checked as the tool's
        permission on the light list."""
        node = self._light_list()
        asked = self.permit(call, [node["id"]], [call.permission])
        if asked:
            return asked
        return {"answer": "allow", **lights_mod.describe(self.store, self.lights)}

    def lights_set(self, call):
        """Set any of off, brightness and follow at once, through the same schema checks as the Lights panel's click
        (Synapse_Overlay's lights_set, DEC-0009: no ask): checked as the tool's permission and action:lights_set on
        the light list, which the permission defaults allow for agents and providers."""
        node = self._light_list()
        wanted = {k: v for k, v in call.inputs.items() if k in LIGHTS_ARGS}
        asked = self.permit(call, [node["id"]], [call.permission, "action:lights_set"])
        if asked:
            return asked
        try:
            lights_mod.set_values(self.store, {LIGHTS_ARGS[k]: v for k, v in wanted.items()})
        except lights_mod.LightsError as e:
            raise Refused(400, "refused", str(e)) from None
        if self.lights is not None:
            self.lights.wake.set()
        return {"answer": "allow", "set": wanted, **lights_mod.describe(self.store, self.lights)}

    def voice_set(self, call):
        """Speak and Volume at once, through the same checks as Settings, Voice (Synapse_Overlay's voice_set: no ask);
        Speak off also stops what is being said. Checked as the tool's permission and action:voice_set on the Voice
        group, which the permission defaults allow for agents and providers."""
        from synapse_hud.core.voice import service as voice_mod
        node = self.store.get(voice_mod.GROUP)
        if node is None or self.voice is None:
            raise Refused(501, "no_capability", "the voice is not set up")
        asked = self.permit(call, [node["id"]], [call.permission, "action:voice_set"])
        if asked:
            return asked
        try:
            done = self.voice.set({k: v for k, v in call.inputs.items() if k in voice_mod.VOICE_SET},
                                  call.caller)
        except (voice_mod.VoiceError, SettingsError) as e:
            raise Refused(400, "refused", str(e)[:600]) from None
        return {"answer": "allow", **done}

    def owner(self, caller):
        if caller == OWNER or caller.startswith(("agent:", "provider:")):
            return caller
        raise Refused(403, "denied", f"{caller} may not own elements")

    def behaviour_problems(self, record):
        """Behaviours.check() for a behaviour about to be written, or for the behaviour an element names."""
        problems = []
        if record["kind"] == "behaviour":
            problems += self.behaviours.check(record)
        ref = record["fields"].get("behaviour") if isinstance(record.get("fields"), dict) else None
        if isinstance(ref, str):
            found = self.store.get(ref)
            if found is not None and found["kind"] == "behaviour":
                problems += self.behaviours.check(found, element=record)
        if problems:
            raise Refused(400, "bad_behaviour", "; ".join(problems)[:2000])

    def unlocked(self, *node_ids):
        """A locked dock is not added to, reordered or emptied (Synapse_Overlay's agent tools: "the dock is locked:
        ask to unlock it first")."""
        for node_id in node_ids:
            if node_id is not None and self.store.get(node_id) is not None and self.tree.locked(node_id):
                raise Refused(409, "locked", f"{node_id} is in a locked dock: the owner unlocks it first")

    def not_full(self, node, parent_id):
        """A key (button) is not put into a dock that holds its keys_max already: refused in the dock's full_note
        words (Synapse_Overlay's agent tools: "the dock is full (59 apps)")."""
        if node.get("kind") == "button":
            room, words = self.tree.room(parent_id)
            if room == 0:
                raise Refused(409, "full", words)

    def auto_refused(self):
        """{dock id: why its auto-hide rule is refused} (core/autohide.py)."""
        from synapse_hud.core import autohide
        from synapse_hud.core import hotkeys as hotkeys_mod
        return autohide.rules(self.store, autohide.config(self.store), hotkeys_mod.Rules.load(self.store))[1]

    def create(self, call):
        record = normalise({**_copy(call.args["record"]), "owner": self.owner(call.caller)})
        record["lifetime"] = None
        kind = self.store.kinds.by_name.get(record["kind"])
        if kind is None:
            raise Refused(400, "refused", "record.kind: there is no kind of that name")
        if call.caller != OWNER and str(record.get("id")).startswith((containers_mod.CONTAINER_PREFIX,
                                                                         containers_mod.ITEM_PREFIX)):
            raise Refused(403, "refused", "ids starting ct. or it. are containers' and items': use container_create "
                                          "and item_add")
        if self.store.shipped_removed(record.get("id")):  # Code and the owner's records may still name it (PR 304).
            raise Refused(403, "refused", f"{record['id']} is a removed shipped record: its id is never taken by "
                                          "another record")
        self.kind_allows(call, record)
        self.guard(call.caller, None, record)
        errors = self.store.kinds.errors(record, quote=False)
        if errors:
            raise RecordInvalid(errors)
        if record.get("parent_id") is not None:
            self.node(call, record["parent_id"])
        self.unlocked(record.get("parent_id"))
        self.not_full(record, record.get("parent_id"))
        self.store.check_write(record, adding=True)  # Placement too, before any ask reaches the owner.
        self.behaviour_problems(record)
        asked = self.permit(call, [record["parent_id"] or BASE], [call.permission, "tool:create"])
        if asked:
            return asked
        with self.store.tx():  # Looked at again with the write: nothing fills the dock in between.
            self.not_full(record, record.get("parent_id"))
            before = self.auto_refused() if record["kind"] == "dock" else None
            done = self.store.create(record)
            if before is not None:  # A dock's auto-hide rule is checked as the overlay's layout checks are.
                new = [why for d, why in self.auto_refused().items() if before.get(d) != why]
                if new:
                    raise Refused(400, "refused", new[0])
        return {"answer": "allow", "created": done["id"], "revision": done["revision"]}

    def move(self, call):
        a = call.args
        node = self.node(call, a["node"])
        self.kind_allows(call, node)
        after = {**node, "parent_id": a["parent_id"], "order": a.get("order", node["order"])}
        self.guard(call.caller, node, after)
        if a["parent_id"] is not None:
            self.node(call, a["parent_id"])
        self.unlocked(node["id"], a["parent_id"])
        moves_in = a["parent_id"] != node["parent_id"]  # A key moved along its own dock adds none.
        if moves_in:
            self.not_full(node, a["parent_id"])
        self.store.check_write(after)  # A loop or a place its kind may not go: refused before any ask.
        self.behaviour_problems(after)
        asked = self.permit(call, [node["id"], a["parent_id"] or BASE], [call.permission, "tool:move"])
        if asked:
            return asked
        with self.store.tx():  # Looked at again with the write: nothing fills the dock in between.
            if moves_in:
                self.not_full(node, a["parent_id"])
            done = self.tree.move(node["id"], a["parent_id"], node["revision"], order=a.get("order"))
        return {"answer": "allow", "moved": done["id"], "parent_id": done["parent_id"], "revision": done["revision"]}

    def delete(self, call):
        node = self.node(call, call.args["node"])
        self.kind_allows(call, node)
        self.unlocked(node["id"])
        with self.store.tx():  # The subtree checked is the one removed: nothing moves into it in between.
            nodes = self.tree.subtree(node["id"])
            for n in nodes:  # Every node removed, not only the top: a store holds config and tool records.
                self.kind_allows(call, n)
                self.guard(call.caller, n, None)
            # A grant covers the nodes the owner saw go: one moved in after his Approve needs its own.
            removes = {**call.inputs, "removes": [[n["id"], n["revision"]] for n in nodes]}
            asked = self.permit(call, [n["id"] for n in nodes], [call.permission, "tool:delete"], removes)
            if asked:
                return asked
            self.tree.delete(node["id"], node["revision"])
        return {"answer": "allow", "deleted": [n["id"] for n in nodes]}

    # The scene's pictures (core/scene.py).

    def _scene_docks(self, call):
        """The docks the caller can see, as the host has them; Refused when no window host runs or none is there."""
        if self.scene is None:
            raise Refused(501, "no_capability", "this build takes no pictures of the scene")
        try:
            docks = self.scene.docks()
        except SceneError as e:
            raise Refused(501, "no_capability", str(e)) from None
        seen = []
        for d in docks:
            node = self.store.get(d["key"])
            if node is not None and self.visible(call.caller, node):
                seen.append(d)
        if not seen:
            raise Refused(409, "refused", self.scene.words("nothing"))
        return seen

    def scene_capture(self, call):
        docks = self._scene_docks(call)
        keys = [d["key"] for d in docks]
        try:  # The mode first, unless a dock denies the caller: the owner is never asked for a picture it then refuses.
            if all(self.answer(call.caller, call.permission, k) != "deny" for k in keys):
                self.scene.mode_allows()
        except SceneError as e:
            raise Refused(409, "refused", str(e)) from None
        asked = self.permit(call, keys, [call.permission])
        if asked:
            return asked
        try:
            return {"answer": "allow", **self.scene.capture(docks)}
        except SceneError as e:
            raise Refused(409, "refused", str(e)) from None

    def scene_snapshot(self, call):
        docks = self._scene_docks(call)
        asked = self.permit(call, [d["key"] for d in docks], [call.permission])
        if asked:
            return asked
        try:
            return {"answer": "allow", **self.scene.snapshot({d["key"] for d in docks} | {"hud.menu", "hud.tip"})}
        except SceneError as e:
            raise Refused(409, "refused", str(e)) from None

    # Rendering (core/renders.py).

    def render_make(self, call):
        a = call.args
        for node_id in list(a.get("nodes") or []) + [a[k] for k in ("compare", "saved") if a.get(k)]:
            node = self.node(call, node_id)  # The nodes named first, so planning never words a node out of sight.
            self.kind_allows(call, node)
            if node_id in (a.get("compare"), a.get("saved")) and node["kind"] != "render":
                raise Refused(400, "not_a_render", f"{node_id} is not a saved render")
        touched, plan = self.renders.touches(a)
        for node_id in touched:
            node = self.store.get(node_id)
            if node is None or not self.visible(call.caller, node):  # Never the id of a node the caller cannot see.
                raise Refused(404, "not_found", "the render would draw nodes you cannot see")
        asked = self.permit(call, touched, [call.permission])
        if asked:
            return asked
        return {"answer": "allow", **self.renders.make(call.caller, a, plan)}

    def render_save(self, call):
        store_id = call.args.get("store") or self.renders.style()["options"]["store"]
        home = self.node(call, store_id)
        self.kind_allows(call, home)
        asked = self.permit(call, [home["id"]], [call.permission])
        if asked:
            return asked
        return {"answer": "allow", **self.renders.save(call.caller, call.args, home["id"])}

    def _saved_render(self, call):
        """The saved render's permission, and for a comment pinned to an element, that element's too: a comment is
        never pinned to a node the caller may not see."""
        node = self.node(call, call.args["render"])
        self.kind_allows(call, node)
        nodes = [node["id"]]
        pinned = (call.args.get("pin") or {}).get("node")
        if pinned and self.store.get(pinned) is not None:  # An element since deleted is only a place in the image.
            nodes.append(self.node(call, pinned)["id"])
        return self.permit(call, nodes, [call.permission])

    def render_label(self, call):
        return self._saved_render(call) or {"answer": "allow", **self.renders.label(call.caller, call.args)}

    def render_comment(self, call):
        return self._saved_render(call) or {"answer": "allow", **self.renders.comment(call.caller, call.args)}
