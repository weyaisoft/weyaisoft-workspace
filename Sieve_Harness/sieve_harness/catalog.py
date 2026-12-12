from pathlib import Path

from .contracts import EXTENSION, strict_json


class ToolCatalog:
    def __init__(self, contracts, version, enabled):
        self.contracts, self.version = contracts, str(version)
        self.enabled = set(enabled)
        self.root = Path(__file__).parent / "tool_modules"
        self.manifests = {}
        self.skills = {}
        for path in sorted(self.root.glob("*/manifest.json")):
            manifest = strict_json(path.read_text())
            contracts.validate(EXTENSION + "manifest", manifest)
            if manifest["id"] != path.parent.name or manifest["id"] in self.manifests:
                raise ValueError("Tool manifest identity does not match its binding")
            skill = path.parent / manifest["skill"]["path"]
            if skill.parent != path.parent or not skill.is_file():
                raise ValueError("Tool skill must resolve within its own module")
            text = skill.read_text()
            expected = f"Manifest revision: {manifest['revision']}. Skill revision: {manifest['skill']['revision']}."
            if expected not in text:
                raise ValueError("Stale tool manifest/skill binding")
            self.manifests[manifest["id"]] = manifest
            self.skills[manifest["id"]] = text
        if self.enabled - self.manifests.keys():
            raise ValueError("Configured tool has no registered manifest")
        for name in self.enabled:
            self.argument_schema(name)

    def argument_schema(self, name):
        manifest = self.manifests[name]
        reference = manifest["arguments"].get(self.version)
        if not reference:
            raise ValueError("Tool has no compatible argument binding")
        uri, pointer = reference.split("#", 1)
        schema = self.contracts.schemas[uri]
        for part in pointer.lstrip("/").split("/"):
            schema = schema[part]
        return reference, schema

    def definitions(self):
        return [{"type": "function", "function": {
            "name": name, "description": self.manifests[name]["description"],
            "parameters": self.argument_schema(name)[1],
        }} for name in sorted(self.enabled)]

    def inspect(self, name=None):
        if name is None:
            return [{"id": tool, "revision": self.manifests[tool]["revision"],
                     "description": self.manifests[tool]["description"]} for tool in sorted(self.enabled)]
        if name not in self.manifests:
            raise ValueError("Unknown tool metadata")
        manifest = self.manifests[name]
        return {"available": name in self.enabled, "manifest": manifest,
                "skill": self.skills[name]}
