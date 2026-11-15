"""Running a tool from a service's UTCP manual (ARC-0006, REQ-0007): the tool.run capability. No window code.

Services are records of the service kind in the services store (REQ-0011): name (also the manual's name), manual_url,
token_variable (the variable the manual's call templates use for the bearer token, or null for none) and token_secret
(the secret holding the token, used by name, or null). A manual or tool URL that is not on this machine (loopback) is
refused, every request utcp-http makes for the HUD (each redirect hop included) is refused unless it is on this machine,
and a tool whose call template needs any variable other than the token's is refused, so a manual cannot draw anything
else out. A secret is read only for a service record the owner wrote himself (owner owner) or the HUD shipped (owner
synapse): an agent's service record, even one the owner approved, could point a secret at a server the agent runs. The
token is never put in a run, an event or an error: it is cut out (as written, percent-encoded, JSON-escaped or inside
base64, as Basic auth sends user:token) of any error text, a tool's schema and its reply. A name two service records share is refused: an agent's record would take the calls.

Each manual is read with the utcp client (utcp 1.2.0, utcp-http) on first use, again when a behaviour naming it is
checked "when set" (fresh), and again when its service record changes; calls hold the manual they use, so a newer
read does not close it underneath them. A tool's inputs are checked against the tool's own input schema when set and
again when run. A tool whose only input is the object its call template names as body_field takes the inputs as that
body (as the HUD's own manual and Synapse_Overlay's do).
"""
from __future__ import annotations

import asyncio
import base64
import contextvars
import ipaddress
import json
import logging
import re
import threading
from urllib.parse import unquote, urlsplit

from jsonschema import Draft202012Validator
from referencing import Registry

from .capabilities import Capability, CapabilityError

SERVICE_NAME = r"^[A-Za-z][A-Za-z0-9_]{0,39}$"
TOOL_NAME = r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$"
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


class _LoopbackSession:
    """An aiohttp session that sends nothing off this machine: utcp-http follows a manual's or tool's redirects itself
    (to any https host, carrying the inputs), and asks this for every hop."""

    def __init__(self, session):
        self.session = session

    def request(self, method, url, **kwargs):
        if not loopback(str(url)):
            raise CapabilityError(f"a redirect left this machine (to {str(urlsplit(str(url)).hostname)[:100]}); "
                                  f"refused")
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
    for e in sorted(validator.iter_errors({body: inputs} if body else inputs),
                    key=lambda e: list(map(str, e.absolute_path))):
        path = list(e.absolute_path)
        if body and path[:1] == [body]:
            path = path[1:]
        out.append(f"inputs.inputs{''.join(f'.{p}' for p in path)}: {e.message[:300]}")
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

    def setup(self, name):
        """(manual_url, token_variable, token) for a service record, or CapabilityError."""
        if not isinstance(name, str) or not re.match(SERVICE_NAME, name):
            raise CapabilityError(f"{str(name)[:40]!r} is not a service name")
        records = self.records(name)
        if not records:
            raise CapabilityError(f"there is no service {name}")
        if len(records) > 1:  # Another record of the same name (an agent's) would take the calls and their inputs.
            raise CapabilityError(f"service {name}: {len(records)} service records have that name "
                                  f"({', '.join(r['id'][:60] for r in records[:5])}); remove all but one")
        record = records[0]
        fields = record["fields"]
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
        return fields["manual_url"], fields.get("token_variable"), token

    def _run(self, coroutine, timeout):
        _guard_requests()

        async def guarded():
            _LOOPBACK_ONLY.set(True)  # This task's own context: only the HUD's calls are held to loopback.
            return await coroutine
        with self.lock:
            if self.loop is None:
                self.loop = loop = asyncio.new_event_loop()

                def serve():
                    loop.run_forever()
                    loop.close()
                threading.Thread(target=serve, daemon=True, name="hud-utcp").start()
        return asyncio.run_coroutine_threadsafe(guarded(), self.loop).result(timeout)

    def _read(self, name, hold=False):
        from utcp.data.auth_implementations.api_key_auth import ApiKeyAuth
        from utcp.utcp_client import UtcpClient
        from utcp_http.http_call_template import HttpCallTemplate

        setup = self.setup(name)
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
                    raise CapabilityError(f"service {name}: its manual could not be read: "
                                          + (result.errors[-1].strip().splitlines()[-1][:300] if result.errors
                                             else "?"))
                tools = {}
                for tool in result.manual.tools:
                    template, short = tool.tool_call_template, tool.name.split(".", 1)[1]
                    if template.call_template_type != "http" or not loopback(getattr(template, "url", "")):
                        raise CapabilityError(f"service {name}: tool {short[:60]} is not on this machine")
                    needed = set(await client.get_required_variables_for_registered_tool(tool.name))
                    if needed - allowed:
                        raise CapabilityError(f"service {name}: tool {short[:60]} needs variables the HUD does not "
                                              f"supply")
                    tools[short] = tool_view(getattr(template, "body_field", None),
                                             _scrub(tool.inputs.model_dump(by_alias=True, exclude_none=True), token))
                return client, tools
            except BaseException:
                await client.close()
                raise

        try:
            client, tools = self._run(read(), MANUAL_TIMEOUT_S)
        except CapabilityError as e:
            raise CapabilityError(_scrub(str(e), token)) from None
        except Exception as e:  # noqa: BLE001 - utcp's own failures, the token cut out.
            raise CapabilityError(_scrub(f"service {name}: its manual could not be read: {type(e).__name__}: {e}",
                                         token)[:400]) from None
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

    def view(self, service, tool, fresh=False):
        """The tool's {schema, body_field}; fresh: read the manual again first (a behaviour being set)."""
        if not isinstance(tool, str) or not re.match(TOOL_NAME, tool):
            raise CapabilityError(f"{str(tool)[:40]!r} is not a tool name")
        setup = self.setup(service)
        with self.lock:
            manual = None if fresh else self.manuals.get(service)
        if manual is None or manual["setup"] != setup or tool not in manual["tools"]:
            manual = self._read(service)
        if tool not in manual["tools"]:
            raise CapabilityError(f"service {service} has no tool {tool}")
        return manual["tools"][tool]

    def call(self, service, tool, inputs):
        """Call a tool with inputs already checked; returns its reply."""
        setup = self.setup(service)
        with self.lock:
            manual = self.manuals.get(service)
            if manual is not None and manual["setup"] != setup:
                manual = None
            if manual is not None:
                manual["users"] += 1
        if manual is None:
            manual = self._read(service, hold=True)
        try:
            view = manual["tools"].get(tool)
            if view is None:
                raise CapabilityError(f"service {service} has no tool {tool}")
            body = {view["body_field"]: inputs} if view["body_field"] else inputs
            reply = self._run(manual["client"].call_tool(f"{service}.{tool}", body), CALL_TIMEOUT_S)
            return _scrub(reply, manual["token"])  # A service may echo the header it was sent.
        except CapabilityError:
            raise
        except Exception as e:  # noqa: BLE001 - the run's failed state, the token cut out.
            raise CapabilityError(_scrub(f"{type(e).__name__}: {e}", manual["token"])[:2000]) from None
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
    """value (text, or JSON-shaped data at any depth, keys too) with the token cut out: as written, percent-encoded (a
    URL carrying it encodes it however its encoder chose), JSON-escaped (an error quotes the server's raw body) or
    inside base64 at any offset (Basic auth, which a manual's template may use, sends base64 of user:token)."""
    if not token:
        return value
    if isinstance(token, str):
        token = re.compile("|".join(["".join(_token_char(ch) for ch in token), *map(re.escape, _base64_forms(token))]))
    if isinstance(value, str):
        return token.sub("***", value)
    if isinstance(value, dict):
        return {_scrub(k, token): _scrub(v, token) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_scrub(v, token) for v in value]
    return value


def _token_char(ch):
    """A pattern for one character of the token: itself or, unless a plain letter or digit, its %XX bytes."""
    if ch.isascii() and ch.isalnum():
        return ch
    forms = [re.escape(ch), "(?i:" + "".join(f"%{b:02x}" for b in ch.encode()) + ")"] + ([r"\+"] if ch == " " else [])
    escaped = {json.dumps(ch)[1:-1]} | ({"\\/"} if ch == "/" else set())  # JSON's \uXXXX, \" and \\, and \/.
    forms += ["(?i:" + re.escape(e) + ")" for e in escaped if e != ch]
    return "(?:" + "|".join(forms) + ")"


def _base64_forms(token):
    """The base64 text (standard and URL-safe, padded or not) that carries only the token's bytes, at each of the three
    offsets it can start at; longest first. Text after the token is not known, so a form ends at the token's last whole
    character unless the token ends the encoded data, as in user:token. At most one character before it is left."""
    forms = set()
    for data in {token.encode("utf-8"), token.encode("latin-1", "ignore")}:  # aiohttp's BasicAuth sends latin-1.
        for shift in range(3):
            start, end = -(-8 * shift // 6), 8 * (shift + len(data)) // 6
            for encode in (base64.b64encode, base64.urlsafe_b64encode):
                text = encode(b"\0" * shift + data).decode("ascii")
                forms.update((text[start:], text[start:].rstrip("="), text[start:end]))
    return sorted((f for f in forms if len(f) >= 4), key=len, reverse=True)


class ToolRun:
    def __init__(self, services):
        self.services = services

    def prepare(self, ctx):
        """The inputs against the tool's own schema: fresh from the manual when set (no run yet), cached when run."""
        if self.services is None:
            return ["there is no services connection"]
        i = ctx.inputs
        try:
            view = self.services.view(i["service"], i["tool"], fresh=ctx.run_id is None)
        except CapabilityError as e:
            return [str(e)]
        return input_problems(view, i["inputs"])

    def targets(self, inputs, element):
        """The service record the tool runs on, so its own permission rules count as well as the element's."""
        return [r["id"] for r in self.services.records(inputs.get("service"))] if self.services is not None else []

    def run(self, ctx):
        i = ctx.inputs

        def call():
            result = self.services.call(i["service"], i["tool"], i["inputs"])
            ctx.report("done", result=result)
        ctx.spawn(call)


def capabilities(services=None):
    tool_run = ToolRun(services)
    return [Capability("tool.run", "Runs a tool from a service's UTCP manual with the inputs, checked against the "
                       "tool's own input schema.", RUN_SCHEMA, tool_run.run, prepare=tool_run.prepare,
                       targets=tool_run.targets)]
