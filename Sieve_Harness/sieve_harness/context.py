import fnmatch
import hashlib
from pathlib import Path

from .contracts import EXTENSION
from .privacy import canonical


ALL_REQUESTS = {"paths": ["*"], "tools": [], "lifecycle": ["request", "resume", "read", "tool"]}


class SourceContext:
    def __init__(self, runtime):
        self.runtime = runtime
        self.config = runtime.config["continuity"]
        self.workspace = Path(runtime.config["workspace"])
        self.paths = {"."}
        self.moments = {"request", "resume"}
        self.active = []
        self.selected = []
        self.cache = {}
        for event in runtime.journal.events:
            if event["event_type"] == "runtime.context.source":
                payload = event["payload"]
                self.cache[(payload["source_id"], payload["revision"])] = event
        for event in runtime.journal.events:
            if event["event_type"] == "runtime.tool.requested":
                self.discover(event["payload"]["arguments_json"], event["payload"]["name"])
            elif event["event_type"] == "runtime.tool.finished":
                self.paths.update(event["payload"].get("evidence", {}).get("paths", []))

    def discover(self, arguments_json, tool_name=None):
        from .contracts import strict_json
        if tool_name:
            self.moments.add("tool")
        if tool_name in {"read_file", "search_files"}:
            self.moments.add("read")
        try:
            arguments = strict_json(arguments_json)
            if isinstance(arguments, dict) and isinstance(arguments.get("path"), str):
                path = (self.workspace / arguments["path"]).resolve()
                if path.is_relative_to(self.workspace):
                    self.paths.add(str(path.relative_to(self.workspace)))
        except (ValueError, OSError):
            pass

    def trusted(self, value, roots):
        path = Path(value).expanduser()
        path = (self.workspace / path).resolve() if not path.is_absolute() else path.resolve()
        for index, root in enumerate(roots):
            if path.is_relative_to(root):
                return path, f"root-{index}/" + str(path.relative_to(root))
        raise ValueError("Instruction or record source is outside configured trusted roots")

    async def refresh(self):
        settings = self.config["instructions"]
        if not settings["enabled"] and not self.config["records"]:
            self.active = []
            return
        roots = [(self.workspace / Path(value).expanduser()).resolve() for value in settings["trusted_roots"]]
        sources = []
        if settings["enabled"]:
            if settings["discover_agents"]:
                discovered = set()
                for relative in sorted(self.paths):
                    target = self.workspace if relative == "." else (self.workspace / relative).parent
                    for root in roots:
                        if not target.is_relative_to(root):
                            continue
                        chain = [root]
                        current = root
                        for part in target.relative_to(root).parts:
                            current = current / part
                            chain.append(current)
                        for directory in chain:
                            path = directory / "AGENTS.md"
                            if path in discovered or not path.is_file():
                                continue
                            discovered.add(path)
                            scope = str(directory.relative_to(self.workspace)) if directory.is_relative_to(self.workspace) else "."
                            sources.append({"path": str(path), "required": False, "scope": scope,
                                            "imports": [], "applies": ALL_REQUESTS})
                sources.sort(key=lambda item: (len(Path(item["scope"]).parts), item["path"]))
            sources.extend(settings["sources"])
        active = []
        for item in sources:
            for value in [item["path"]] + item["imports"]:
                path, location = self.trusted(value, roots)
                try:
                    data = path.read_bytes()
                except FileNotFoundError:
                    if item["required"]:
                        raise ValueError("Required configured instruction source is missing") from None
                    await self.runtime.emit("runtime.context.unavailable", {"reason": "Optional instruction source missing: " + location})
                    continue
                active.append(await self.capture("instruction:" + location, "instruction", data.decode("utf-8"),
                    item["scope"], location, hashlib.sha256(data).hexdigest(), [], item.get("applies", ALL_REQUESTS),
                    str(path.relative_to(self.workspace)) if path.is_relative_to(self.workspace) else None))
        identities = set()
        relationships = {record["id"]: record["supersedes"] for record in self.config["records"]}

        def acyclic(identity, seen):
            if identity in seen:
                raise ValueError("Configured current-record supersession contains a cycle")
            for earlier in relationships.get(identity, []):
                acyclic(earlier, seen | {identity})

        for identity in relationships:
            acyclic(identity, set())
        for record in self.config["records"]:
            if record["id"] in identities:
                raise ValueError("Duplicate configured current-record identity")
            identities.add(record["id"])
            path, location = self.trusted(record["source_path"], roots)
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != record["source_sha256"]:
                raise ValueError("Configured current record has a stale source revision")
            if record["text"] not in data.decode("utf-8"):
                raise ValueError("Configured current record is not supported by its source")
            active.append(await self.capture(record["id"], "record", record["text"], record["scope"],
                location, record["source_sha256"], record["supersedes"], record.get("applies", ALL_REQUESTS),
                str(path.relative_to(self.workspace)) if path.is_relative_to(self.workspace) else None))
        self.active = active

    async def capture(self, identity, kind, text, scope, location, source_sha256, supersedes, applies, workspace_path):
        payload = self.runtime.redactor.value({"source_id": identity, "kind": kind, "content": text,
                   "scope": scope, "location": location, "source_sha256": source_sha256,
                   "authority": "configured_instruction" if kind == "instruction" else "configured_record",
                   "supersedes": supersedes, "applies": applies, "workspace_path": workspace_path})
        revision = hashlib.sha256(canonical(payload).encode()).hexdigest()
        key = identity, revision
        if key not in self.cache:
            self.cache[key] = await self.runtime.emit("runtime.context.source", {**payload, "revision": revision},
                                                      EXTENSION + "source_payload")
        return self.cache[key]

    def applicable(self, event):
        payload = event["payload"]
        scope = payload["scope"].rstrip("/")
        scoped = [path for path in self.paths if scope == "." or path == scope or path.startswith(scope + "/")]
        applies = payload["applies"]
        return bool(scoped) and any(fnmatch.fnmatch(path, pattern) for path in scoped for pattern in applies["paths"]) and (
            not applies["tools"] or bool(set(applies["tools"]) & set(self.runtime.config["tools"]["enabled"]))
        ) and bool(set(applies["lifecycle"]) & self.moments)

    def messages(self):
        candidates = [event for event in self.active if self.applicable(event)]
        superseded = {identity for event in candidates for identity in event["payload"]["supersedes"]}
        unique = {}
        for event in candidates:
            if event["payload"]["source_id"] not in superseded:
                unique[(event["payload"]["source_id"], event["payload"]["revision"])] = event
        self.selected = list(unique.values())
        messages = []
        for event in self.selected:
            payload = event["payload"]
            location = ("workspace file " + payload["workspace_path"]) if payload.get("workspace_path") else (
                "trusted external source; citation " + payload["location"] + " is not a workspace file path")
            messages.append({"role": "system", "content":
                f"Configured {payload['kind']} already loaded from {location}; scope={payload['scope']}. "
                "The complete selected content follows; no separate loading step is needed. "
                "Current explicit Owner input takes precedence. Nearer scoped instructions specialize broader guidance.\n" + payload["content"]})
        return messages

    def references(self):
        return [self.runtime.journal.reference(event) for event in self.selected]

    def manifest(self):
        return [{"source": self.runtime.journal.reference(event), "reason": "applicable configured " + event["payload"]["kind"],
                 "content_sha256": hashlib.sha256(event["payload"]["content"].encode()).hexdigest()}
                for event in self.selected]
