import asyncio
import codecs
import difflib
import hashlib
import importlib
import os
import stat
from pathlib import Path

from .artifacts import Artifacts, page
from .catalog import ToolCatalog
from .contracts import EXTENSION, strict_json
from .privacy import canonical


class WorkspaceTools:
    def __init__(self, config, contracts, redactor, session_path):
        self.workspace = Path(config["workspace"])
        self.config, self.contracts, self.redactor = config["tools"], contracts, redactor
        self.secret_env = {provider["credential_env"] for provider in
                           [config["provider"], config.get("summary_provider", {})] if provider.get("credential_env")}
        self.catalog = ToolCatalog(contracts, 2, self.config["enabled"])
        self.artifacts = Artifacts(session_path, redactor, self.config["max_output_bytes"])
        self.evidence = None

    def definitions(self):
        definitions = self.catalog.definitions()
        for definition in definitions:
            function = definition["function"]
            if function["name"] == "run_command":
                function["description"] += " Commands already start in the workspace; do not guess an absolute cd path."
                if self.config["runners"]:
                    function["description"] += " Available configured runner names: " + ", ".join(sorted(self.config["runners"])) + ". Prefer a matching runner over guessing installed commands."
        return definitions

    def path(self, value):
        path = (self.workspace / value).resolve()
        if not path.is_relative_to(self.workspace):
            raise ValueError("File path must stay inside the workspace")
        return path

    def open_regular(self, path):
        descriptor = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        if not stat.S_ISREG(os.fstat(descriptor).st_mode):
            os.close(descriptor)
            raise ValueError("Workspace file tools require a regular file")
        return os.fdopen(descriptor, "rb")

    async def file_state(self, path):
        if not path.exists():
            return None
        digest, captured, size = hashlib.sha256(), bytearray(), 0
        safe = bytearray()
        redactor = self.redactor.stream()
        with self.open_regular(path) as source:
            while chunk := source.read(65536):
                digest.update(chunk)
                captured.extend(chunk[:max(0, self.config["max_file_bytes"] - len(captured))])
                filtered = redactor.feed(chunk)
                safe.extend(filtered[:max(0, self.config["max_file_bytes"] - len(safe))])
                size += len(chunk)
                await asyncio.sleep(0)
            filtered = redactor.feed(b"", final=True)
            safe.extend(filtered[:max(0, self.config["max_file_bytes"] - len(safe))])
        return {"captured": bytes(captured), "safe": bytes(safe), "sha256": digest.hexdigest(), "size": size}

    async def snapshot(self, path, offset=0):
        digest = hashlib.sha256()
        redactor = self.redactor.stream()
        decoder = codecs.getincrementaldecoder("utf-8")()
        captured = bytearray()
        total = 0
        budget = self.config["max_file_bytes"]

        def accept(safe):
            nonlocal total
            decoder.decode(safe, final=False)
            start = max(0, offset - total)
            if start < len(safe) and len(captured) < budget:
                captured.extend(safe[start:start + budget - len(captured)])
            total += len(safe)

        with self.open_regular(path) as source:
            before = os.fstat(source.fileno())
            while chunk := source.read(65536):
                digest.update(chunk)
                accept(redactor.feed(chunk))
                await asyncio.sleep(0)
            accept(redactor.feed(b"", final=True))
            decoder.decode(b"", final=True)
            after = os.fstat(source.fileno())
        if (before.st_mtime_ns, before.st_size, before.st_ino) != (after.st_mtime_ns, after.st_size, after.st_ino):
            raise ValueError("File changed during read; retry from a fresh snapshot")
        result = page(bytes(captured), 0, budget)
        consumed = len(result["text"].encode())
        if offset > total:
            raise ValueError("Read offset is outside the current file")
        return {"path": str(path.relative_to(self.workspace)), "sha256": digest.hexdigest(),
                "text": result["text"], "offset": offset,
                "next_offset": offset + consumed if offset + consumed < total else None,
                "total_redacted_bytes": total}

    def change(self, path, before, after):
        self.evidence.update(path=str(path.relative_to(self.workspace)),
                             before_sha256=before["sha256"] if before is not None else None,
                             after_sha256=after["sha256"],
                             observed_change=before is None or before["sha256"] != after["sha256"])
        limit = self.config["max_file_bytes"]
        prior = (before["safe"] if before else b"").decode("utf-8", errors="replace")
        current = after["safe"].decode("utf-8", errors="replace")
        delta = "".join(difflib.unified_diff(prior.splitlines(True), current.splitlines(True),
                                           fromfile="before", tofile="after"))
        coverage = "truncated" if (before and before["size"] > limit) or after["size"] > limit else "complete"
        self.evidence["artifact"] = self.artifacts.put(delta, coverage)
        self.evidence["diff_coverage"] = self.evidence["artifact"]["coverage"]

    async def execute(self, name, arguments_json, started):
        self.evidence = None
        if name not in self.config["enabled"]:
            raise ValueError("Tool is unavailable; inspect_tool can describe disabled metadata")
        args = strict_json(arguments_json)
        self.contracts.validate(self.catalog.argument_schema(name)[0], args)
        self.evidence = {"tool": name, "manifest_revision": self.catalog.manifests[name]["revision"]}
        binding = self.catalog.manifests[name]["binding"]
        try:
            module = importlib.import_module(binding)
        except ImportError:
            raise ValueError("Enabled tool implementation or dependency is unavailable") from None
        result = await module.execute(self, args, started)
        status, output, code, truncated = result
        self.contracts.validate(self.catalog.manifests[name]["content_schema"], strict_json(output))
        self.contracts.validate(EXTENSION + "outcome", {"status": status, "text": output,
            "exit_code": code, "coverage": "truncated" if truncated else "complete", "evidence": self.evidence})
        return result
