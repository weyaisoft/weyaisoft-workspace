"""Running a tool from a service's UTCP manual (ARC-0006, REQ-0007): the tool.run capability. No window code.

Services are records of the service kind in the services store (REQ-0011): name (also the manual's name), manual_url,
token_variable (the variable the manual's call templates use for the bearer token, or null for none) and token_secret
(the secret holding the token, used by name, or null). A manual or tool URL that is not on this machine (loopback) is
refused, every request utcp-http makes for the HUD (each redirect hop included) is refused unless it is on this machine,
and a tool whose call template needs any variable other than the token's is refused, so a manual cannot draw anything
else. A secret is read only for a service record the owner wrote himself (owner owner) or the HUD shipped (owner
synapse): an agent's service record, even one the owner approved, could point a secret at a server the agent runs. A name
two service records share is refused: an agent's record would take the calls. A behaviour sends its inputs only to a
service record the owner or the HUD wrote, or one its own owner wrote, so after the owner removes a service an agent that
writes a record of the same name gets none of the calls his behaviours make. Names are lower case and exact, so no
lookalike of a name can be written.

A service may echo the token it is sent, in any encoding, so nothing the service sends reaches a run, an event or an
error as text: a run's result holds only the fields the tool's output schema declares (what the tool says it
answers), a failure says only what kind it was and the HTTP status, and a tool's input problems name the input and the
schema rule, never the schema's own values. The token as written is cut out of the result as a last guard.

Each manual is read with the utcp client (utcp 1.2.0, utcp-http) on first use, again when a behaviour naming it is
checked "when set" (fresh), and again when its service record changes; calls hold the manual they use, so a newer
read does not close it underneath them. A tool's inputs are checked against the tool's own input schema when set and
again when run. A tool whose only input is the object its call template names as body_field takes the inputs as that
body (as the HUD's own manual and Synapse_Overlay's do). A reply of status needs_approval is never a result: call()
raises approvals.NeedsApproval with its words and approval, and tool.run asks the owner before calling again with his
grant (core/approvals.py).
"""
from __future__ import annotations

import asyncio
import contextvars
import ipaddress
import logging
import re
import threading
from urllib.parse import unquote, urlsplit

import aiohttp
from jsonschema import Draft202012Validator
from referencing import Registry

from . import approvals
from .capabilities import Capability, CapabilityError

SERVICE_NAME = r"^[a-z][a-z0-9_]{0,39}(?!\n)$"  # (?!\n): Python's $ also matches before a final newline.
TOOL_NAME = r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}(?!\n)$"
TA_OWNER_VARIABLE = "TA_TABLET_OWNER_TOKEN"
TA_OWNER_SLOT = "training_assistant_tablet_owner"
SECRET_OWNERS = ("owner", "synapse")  # Who may name a secret on a service record (fixed principals, not settings).
MANUAL_TIMEOUT_S, CALL_TIMEOUT_S = 15, 40  # utcp-http gives up after 10 s on a manual and 30 s on a call.
RUN_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["service", "tool", "inputs"],
              "properties": {"service": {"type": "string", "pattern": SERVICE_NAME},
                             "tool": {"type": "string", "pattern": TOOL_NAME},
                             "inputs": {"type": "object"}}}


def loopback(url):
    try:
        parts = urlsplit(url)
        host = parts.hostname
        if parts.scheme not in ("http", "https") or not host:
            return False
        return host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


_LOOPBACK_ONLY = contextvars.ContextVar("hud_loopback_only", default=False)
_REQUIRED_BEARER = contextvars.ContextVar("hud_required_bearer", default=None)


class _LoopbackSession:
    """An aiohttp session that sends nothing off this machine: utcp-http follows a manual's or tool's redirects itself
    (to any https host, carrying the inputs), and asks this for every hop."""

    def __init__(self, session):
        self.session = session

    def request(self, method, url, **kwargs):
        if not loopback(str(url)):
            raise CapabilityError("a redirect left this machine; refused")
        bearer = _REQUIRED_BEARER.get()
        if bearer is not None:
            authorization = [value for name, value in (kwargs.get("headers") or {}).items()
                             if name.lower() == "authorization"]
            if authorization != [bearer]:
                raise CapabilityError("a tool request did not carry the selected record's bearer; refused")
        return self.session.request(method, url, **kwargs)

    def __getattr__(self, name):
        return getattr(self.session, name)


def _guard_requests():
    """Route utcp-http's requests (utcp-http 1.1.15, pinned) through _LoopbackSession while the HUD's calls run."""
    from utcp_http import http_communication_protocol as http
    original = http.safe_request_with_redirects
    if getattr(original, "hud_loopback", False):
        return

    def guarded(session, method, url, **kwargs):
        return original(_LoopbackSession(session) if _LOOPBACK_ONLY.get() else session, method, url, **kwargs)
    guarded.hud_loopback = True
    http.safe_request_with_redirects = guarded


def _object_schema(node, schema):
    for _ in range(16):
        ref = node.get("$ref") if isinstance(node, dict) else None
        if not (isinstance(ref, str) and ref.startswith("#/")):
            break
        node = schema
        for part in ref[2:].split("/"):
            node = node.get(unquote(part).replace("~1", "/").replace("~0", "~")) if isinstance(node, dict) else None
    return isinstance(node, dict) and (node.get("type") == "object" or isinstance(node.get("properties"), dict))


def tool_view(body_field, schema):
    """{"schema": what the inputs are checked against, "body_field": the field they are sent as, or None}."""
    properties = schema.get("properties")
    if (body_field and isinstance(properties, dict) and set(properties) == {body_field}
            and _object_schema(properties[body_field], schema)):
        return {"schema": schema, "body_field": body_field}
    return {"schema": schema, "body_field": None}


def input_problems(view, inputs):
    """'inputs.path: message' for inputs against a tool's schema (nothing is ever fetched)."""
    body = view["body_field"]
    out = []
    validator = Draft202012Validator(view["schema"], registry=Registry())
    try:
        errors = sorted(validator.iter_errors({body: inputs} if body else inputs),
                        key=lambda e: list(map(str, e.absolute_path)))
    except Exception:  # noqa: BLE001 - an unknown type or a $ref nothing answers: its text quotes the schema.
        return ["inputs: the tool's input schema could not be checked"]
    for e in errors:
        path = list(e.absolute_path)
        if body and path[:1] == [body]:
            path = path[1:]
        out.append(f"inputs.inputs{''.join(f'.{p}' for p in path)}: does not meet the tool's schema "
                   f"({e.validator})")  # Its message quotes the schema, which is the service's text.
    return out


class Services:
    """The services tool.run calls. Calls block their own thread while utcp runs on this object's event loop."""

    def __init__(self, store, secret=lambda name: None):
        """secret(name) -> the token text or None: the sealed secrets store (REQ-0011); none is read otherwise."""
        self.store, self.secret = store, secret
        self.lock = threading.Lock()
        self.loop = None
        self.manuals = {}  # name -> {client, setup, tools, token, users, retired}
        for name in ("utcp", "utcp_http"):  # Their logs quote what a service sent, past the token scrub.
            logging.getLogger(name).setLevel(logging.CRITICAL + 1)

    def records(self, name):
        """The service records named name: one, or none; two or more is refused when used (setup)."""
        return [n for n in self.store.nodes("service") if n["fields"].get("name") == name]

    def setup(self, name, owner=None, *, credentialed_record=None, tablet_owner=False):
        """(manual_url, token_variable, token) for a service record a behaviour owned by owner may use, or
        CapabilityError."""
        if not isinstance(name, str) or not re.fullmatch(SERVICE_NAME, name):
            raise CapabilityError(f"{str(name)[:40]!r} is not a service name")
        records = self.records(name)
        if not records:
            raise CapabilityError(f"there is no service {name}")
        if len(records) > 1:  # Another record of the same name (an agent's) would take the calls and their inputs.
            raise CapabilityError(f"service {name}: {len(records)} service records have that name "
                                  f"({', '.join(r['id'][:60] for r in records[:5])}); remove all but one")
        record = records[0]
        fields = record["fields"]
        if credentialed_record is not None and (record != credentialed_record or record["owner"] != owner
                or not fields.get("token_secret") or not fields.get("token_variable")):
            raise CapabilityError(f"service {name}: the selected credentialed record has changed")
        tablet_credential = (fields.get("token_variable") == TA_OWNER_VARIABLE
                             or fields.get("token_secret") == TA_OWNER_SLOT)
        if tablet_credential and not (tablet_owner and owner == "owner" and credentialed_record is not None):
            raise CapabilityError("the TA tablet owner credential is reserved for the bound tablet")
        if not loopback(fields["manual_url"]):
            raise CapabilityError(f"service {name}: its manual is not on this machine (loopback only)")
        token = None
        if fields.get("token_secret"):
            if record["owner"] not in SECRET_OWNERS:
                raise CapabilityError(f"service {name}: a secret is sent only to a service the owner set up himself; "
                                      f"this one is {record['owner'][:60]}'s")
            token = self.secret(fields["token_secret"])
            if not token:
                raise CapabilityError(f"service {name}: its token is not set")
        if record["owner"] not in (*SECRET_OWNERS, owner):  # A name reused by an agent after the owner removed his.
            raise CapabilityError(f"service {name}: a behaviour sends its inputs only to a service the owner, the HUD or "
                                  f"the behaviour's own owner set up")
        return fields["manual_url"], fields.get("token_variable"), token

    def _run(self, coroutine, timeout, *, bearer=None):
        _guard_requests()

        async def guarded():
            _LOOPBACK_ONLY.set(True)  # This task's own context: only the HUD's calls are held to loopback.
            _REQUIRED_BEARER.set(bearer)  # UTCP can strip Authorization when it follows a redirect.
            return await coroutine
        with self.lock:
            if self.loop is None:
                self.loop = loop = asyncio.new_event_loop()

                def serve():
                    loop.run_forever()
                    loop.close()
                threading.Thread(target=serve, daemon=True, name="hud-utcp").start()
        return asyncio.run_coroutine_threadsafe(guarded(), self.loop).result(timeout)

    def _read(self, name, setup, hold=False):
        from utcp.data.auth_implementations.api_key_auth import ApiKeyAuth
        from utcp.utcp_client import UtcpClient
        from utcp_http.http_call_template import HttpCallTemplate

        url, token_variable, token = setup
        variable = f"{name.replace('_', '__')}_{token_variable}" if token_variable else None
        allowed = {variable} if variable else set()

        async def read():
            client = await UtcpClient.create(config={"variables": {variable: token} if variable else {}})
            try:
                auth = ApiKeyAuth(api_key="Bearer ${" + token_variable + "}", var_name="Authorization",
                                  location="header") if token_variable else None
                result = await client.register_manual(HttpCallTemplate(name=name, url=url, http_method="GET",
                                                                       auth=auth))
                if not result.success:
                    raise CapabilityError(f"service {name}: its manual could not be read"
                                          + _manual_failure(name, result.errors[-1] if result.errors else ""))
                tools = {}
                for tool in result.manual.tools:  # Names the manual gives are never quoted: they are its text.
                    template, short = tool.tool_call_template, tool.name.split(".", 1)[1]
                    if template.call_template_type != "http" or not loopback(getattr(template, "url", "")):
                        raise CapabilityError(f"service {name}: one of its tools is not on this machine")
                    needed = set(await client.get_required_variables_for_registered_tool(tool.name))
                    if needed - allowed:
                        raise CapabilityError(f"service {name}: one of its tools needs variables the HUD does not "
                                              f"supply")
                    auth = getattr(template, "auth", None)
                    bearer = (variable in needed and isinstance(auth, ApiKeyAuth) and auth.location == "header"
                              and auth.var_name.lower() == "authorization"
                              and auth.api_key == "Bearer ${" + token_variable + "}")
                    tools[short] = {**tool_view(getattr(template, "body_field", None),
                                                tool.inputs.model_dump(by_alias=True, exclude_none=True)),
                                    "outputs": tool.outputs.model_dump(by_alias=True, exclude_none=True),
                                    "bearer": bearer}
                return client, tools
            except BaseException:
                await client.close()
                raise

        try:
            client, tools = self._run(read(), MANUAL_TIMEOUT_S)
        except CapabilityError:
            raise
        except Exception as e:  # noqa: BLE001 - utcp's own failures: their kind only, never their text.
            raise CapabilityError(f"service {name}: its manual could not be read ({_failure(e)})") from None
        manual = {"client": client, "setup": setup, "tools": tools, "token": token, "users": 1 if hold else 0,
                  "retired": False}
        with self.lock:
            old = self.manuals.get(name)
            self.manuals[name] = manual
            drop = self._retire(old)
        if drop is not None:
            self._close(drop)
        return manual

    def _retire(self, manual):
        """Under the lock: a replaced manual's client to close now, or None while a call still holds it."""
        if manual is None:
            return None
        manual["retired"] = True
        return manual["client"] if manual["users"] == 0 else None

    def _close(self, client):
        if self.loop is not None:
            asyncio.run_coroutine_threadsafe(client.close(), self.loop)

    def view(self, service, tool, fresh=False, owner=None):
        """The tool's {schema, body_field} for a behaviour owned by owner; fresh: read the manual again first (a
        behaviour being set)."""
        if not isinstance(tool, str) or not re.fullmatch(TOOL_NAME, tool):
            raise CapabilityError(f"{str(tool)[:40]!r} is not a tool name")
        setup = self.setup(service, owner)
        with self.lock:
            manual = None if fresh else self.manuals.get(service)
        if manual is None or manual["setup"] != setup or tool not in manual["tools"]:
            manual = self._read(service, setup)
        if tool not in manual["tools"]:
            raise CapabilityError(f"service {service} has no tool {tool}")
        return manual["tools"][tool]

    def call(self, service, tool, inputs, owner=None, *, credentialed_record=None):
        """Call a tool with checked inputs. When a credentialed record is selected, require that record and its bearer."""
        setup = self.setup(service, owner, credentialed_record=credentialed_record)
        credentialed = credentialed_record is not None
        with self.lock:
            manual = self.manuals.get(service)
            if manual is not None and (manual["setup"] != setup or
                    (credentialed and not manual["tools"].get(tool, {}).get("bearer"))):
                # A service can restore a missing tool or bearer without changing its HUD record.
                manual = None
            if manual is not None:
                manual["users"] += 1
        if manual is None:
            manual = self._read(service, setup, hold=True)
        try:
            view = manual["tools"].get(tool)
            if view is None:
                raise CapabilityError("its manual has no such tool")
            if credentialed and not view["bearer"]:
                raise CapabilityError("its tool does not use the selected record's bearer")
            body = {view["body_field"]: inputs} if view["body_field"] else inputs
            bearer = f"Bearer {manual['token']}" if credentialed else None
            reply = self._run(manual["client"].call_tool(f"{service}.{tool}", body), CALL_TIMEOUT_S, bearer=bearer)
            asked = approvals.needs_approval(_scrub(reply, manual["token"]), tool,
                                             lambda: approvals.config(self.store)["words"])
            if asked is not None:  # the owner's say first (core/approvals.py call_approved): its words, never a result.
                raise approvals.NeedsApproval(str(asked["what"]), asked["approval"]["tool"],
                                              asked["approval"]["inputs_sha256"])
            return _scrub(declared(reply, view["outputs"]), manual["token"])
        except approvals.NeedsApproval:
            raise
        except CapabilityError as e:
            raise CapabilityError(f"service {service}: tool {tool}: {e}") from None
        except aiohttp.ClientResponseError as e:  # Its status only: the message quotes the server's body.
            raise CapabilityError(f"service {service}: tool {tool} answered HTTP {int(e.status)}") from None
        except Exception as e:  # noqa: BLE001 - the run's failed state: its kind only, never its text.
            raise CapabilityError(f"service {service}: tool {tool} failed ({_failure(e)})") from None
        finally:
            with self.lock:
                manual["users"] -= 1
                drop = manual["client"] if manual["retired"] and manual["users"] == 0 else None
            if drop is not None:
                self._close(drop)

    def close(self):
        with self.lock:
            manuals, self.manuals = list(self.manuals.values()), {}
            loop, self.loop = self.loop, None
        if loop is None:
            return
        for manual in manuals:
            try:
                asyncio.run_coroutine_threadsafe(manual["client"].close(), loop).result(5)
            except Exception:  # noqa: BLE001 - closing is best effort.
                pass
        loop.call_soon_threadsafe(loop.stop)


def _scrub(value, token):
    """value (text, or JSON-shaped data at any depth, keys too) with the token as written cut out: the last guard."""
    if not token:
        return value
    if isinstance(value, str):
        return value.replace(token, "***")
    if isinstance(value, dict):
        return {_scrub(k, token): _scrub(v, token) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_scrub(v, token) for v in value]
    return value


_DROPPED = object()
_JSON_TYPES = {str: "string", bool: "boolean", int: "integer", float: "number", type(None): "null"}


def declared(value, schema):
    """value cut down to what schema (a tool's output schema) declares: an object's declared properties (and, when
    additionalProperties is a schema, its other keys as that schema keeps them), an array's items, a scalar of a declared type or one of its enum/const values; anyOf/oneOf take the first branch that keeps
    it. Anything undeclared is dropped (None at the top or in an array), so an echo the tool does not declare is never
    kept. A schema declaring nothing keeps nothing. Each (value, schema) pair is worked out once, so a schema whose
    branches refer back to themselves costs no more than its size."""
    seen = {}

    def resolve(node):
        for _ in range(16):  # Local $refs only, as the tool's schema is checked (nothing is fetched).
            ref = node.get("$ref") if isinstance(node, dict) else None
            if not (isinstance(ref, str) and ref.startswith("#")):
                break
            node = schema
            for part in (ref[2:].split("/") if ref != "#" else []):
                node = node.get(unquote(part).replace("~1", "/").replace("~0", "~")) if isinstance(node, dict) else None
        return node

    def walk(value, node, depth):
        key = (id(value), id(node))
        if key in seen:
            return seen[key]
        seen[key] = _DROPPED  # While it is worked out: a branch back to it keeps nothing.
        node, kept = resolve(node), _DROPPED
        if isinstance(node, dict) and depth < 64:
            properties, items, types = node.get("properties"), node.get("items"), node.get("type")
            extra = node.get("additionalProperties")
            properties = properties if isinstance(properties, dict) else None
            extra = extra if isinstance(extra, dict) else None
            types = [types] if isinstance(types, str) else types if isinstance(types, list) else []
            if isinstance(value, dict) and (properties is not None or extra is not None):
                kept = {}
                for name, item in value.items():
                    sub = properties[name] if properties is not None and name in properties else extra
                    if sub is not None and (v := walk(item, sub, depth + 1)) is not _DROPPED:
                        kept[name] = v
            elif isinstance(value, list) and isinstance(items, dict):
                kept = [None if v is _DROPPED else v for v in (walk(x, items, depth + 1) for x in value)]
            elif type(value) in _JSON_TYPES:
                json_type = _JSON_TYPES[type(value)]
                enum = node.get("enum")
                if (json_type in types or (json_type == "integer" and "number" in types)
                        or (isinstance(enum, list) and value in enum) or ("const" in node and node["const"] == value)):
                    kept = value
            for branch in [b for k in ("anyOf", "oneOf") if isinstance(node.get(k), list) for b in node[k]]:
                if kept is not _DROPPED:
                    break
                kept = walk(value, branch, depth + 1)
        seen[key] = kept
        return kept

    kept = walk(value, schema, 0)
    return None if kept is _DROPPED else kept


def _failure(e):
    """What kind of failure e is, in words that carry none of its text."""
    if isinstance(e, TimeoutError):
        return "no answer in time"
    if isinstance(e, aiohttp.ClientResponseError):
        return f"HTTP {int(e.status)}"
    if isinstance(e, aiohttp.ClientConnectionError):
        return "nothing answered"
    return type(e).__name__


def _manual_failure(name, error):
    """' (HTTP <status>)' from utcp-http's error for a manual that could not be read, or ''. Only the status digits
    are read from it, at the place utcp-http puts them; the rest quotes the server."""
    match = re.match(rf"Error connecting to HTTP provider '{re.escape(name)}': (\d{{3}}), ", error)
    return f" (HTTP {match.group(1)})" if match else ""


class ToolRun:
    def __init__(self, services):
        self.services = services

    def prepare(self, ctx):
        """The inputs against the tool's own schema: fresh from the manual when set (no run yet), cached when run."""
        if self.services is None:
            return ["there is no services connection"]
        i = ctx.inputs
        try:
            view = self.services.view(i["service"], i["tool"], fresh=ctx.run_id is None,
                                      owner=ctx.behaviour["owner"])
        except CapabilityError as e:
            return [str(e)]
        return input_problems(view, i["inputs"])

    def targets(self, inputs, element):
        """The service record the tool runs on, so its own permission rules count as well as the element's."""
        return [r["id"] for r in self.services.records(inputs.get("service"))] if self.services is not None else []

    def run(self, ctx):
        """The tool called on a thread of its own. One that answers needs_approval asks the owner on the trusted surface
        (core/approvals.py call_approved): the run waits (with the ask's id), then runs again with his grant, or ends
        cancelled with the reason; its final report says whether it was approved."""
        i = ctx.inputs

        def call():
            try:
                result, approved = approvals.call_approved(
                    self.services, ctx.behaviours.permissions, ctx.store, i["service"], i["tool"], i["inputs"],
                    owner=ctx.behaviour["owner"], waiting=lambda ask_id: ctx.report("waiting", ask_id=ask_id,
                                                                                    asks="service"),
                    running=lambda: ctx.report("running"))
            except approvals.NotApproved as e:
                ctx.report("cancelled", reason=str(e)[:1000], approved=False)
                return
            ctx.report("done", result=result, approved=approved)
        ctx.spawn(call)


def capabilities(services=None):
    tool_run = ToolRun(services)
    return [Capability("tool.run", "Runs a tool from a service's UTCP manual with the inputs, checked against the "
                       "tool's own input schema.", RUN_SCHEMA, tool_run.run, prepare=tool_run.prepare,
                       targets=tool_run.targets)]
