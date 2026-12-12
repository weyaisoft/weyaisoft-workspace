import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource


ROOT = Path(__file__).resolve().parents[1]
RUNTIME = "urn:sieve-harness:runtime:1#/$defs/"
EXTENSION = "urn:sieve-harness:runtime:2#/$defs/"
BUDGET = "urn:sieve-harness:runtime:3#/$defs/"
COUNTED = "urn:sieve-harness:runtime:4#/$defs/"
CURRENT = "urn:sieve-harness:runtime:5#/$defs/"
OBSERVATIONS = "urn:sieve-harness:observations:1#/$defs/"
DEVELOPMENT = "urn:sieve-harness:development:1#/$defs/"


def strict_json(text):
    def pairs(entries):
        result = {}
        for key, value in entries:
            if key in result:
                raise ValueError("Duplicate JSON key")
            result[key] = value
        return result

    def invalid(value):
        raise ValueError("Non-finite JSON value")

    return json.loads(text, object_pairs_hook=pairs, parse_constant=invalid)


class Contracts:
    def __init__(self):
        self.schemas = {}
        registry = Registry()
        for path in (ROOT / "templates/schemas").glob("*.schema.json"):
            schema = strict_json(path.read_text())
            Draft202012Validator.check_schema(schema)
            if "$id" in schema:
                self.schemas[schema["$id"]] = schema
                registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))
        self.registry = registry

    def rendered_schema(self, reference):
        def expand(value, resolver):
            if isinstance(value, list):
                return [expand(item, resolver) for item in value]
            if not isinstance(value, dict):
                return value
            if "$ref" in value:
                resolved = resolver.lookup(value["$ref"])
                target = expand(resolved.contents, resolved.resolver)
                siblings = {key: expand(item, resolver) for key, item in value.items() if key != "$ref"}
                return {"allOf": [target, siblings]} if siblings else target
            return {key: expand(item, resolver) for key, item in value.items()}
        return expand({"$ref": reference}, self.registry.resolver())

    def validate(self, name, value):
        reference = name if name.startswith("urn:") else RUNTIME + name
        uri, _, pointer = reference.partition("#")
        definition = self.schemas.get(uri)
        try:
            for part in pointer.lstrip("/").split("/") if pointer else []:
                definition = definition[part]
        except (KeyError, TypeError):
            definition = None
        if definition is None:
            raise ValueError("Unsupported contract reference")
        validator = Draft202012Validator({"$ref": reference}, registry=self.registry,
                                        format_checker=FormatChecker())
        error = next(validator.iter_errors(value), None)
        if error:
            location = ".".join(map(str, error.absolute_path)) or "root"
            raise ValueError(f"Invalid {name.rsplit('/', 1)[-1]} at {location}")
        return value


def load_config(path):
    config = strict_json(Path(path).expanduser().read_text())
    contracts = Contracts()
    version = config.get("schema_version")
    if version not in (1, 2, 3, 4, 5):
        raise ValueError("Unsupported runtime configuration version")
    contracts.validate(CURRENT + "config" if version == 5 else COUNTED + "config" if version == 4 else BUDGET + "config" if version == 3 else EXTENSION + "config" if version == 2 else "config", config)
    workspace = Path(config["workspace"]).expanduser().resolve()
    state = Path(config["state_dir"]).expanduser().resolve()
    if not workspace.is_dir():
        raise ValueError("Workspace must be an existing directory")
    if state.is_relative_to(workspace):
        raise ValueError("Private state must be outside the workspace")
    context = config["context"]
    if version >= 4 and context["context_window_tokens"] is not None and context["headroom_tokens"] is not None:
        if context["headroom_tokens"] >= context["context_window_tokens"]:
            raise ValueError("Compaction headroom must be smaller than the configured context window")
    if version < 3:
        available = context["limit_tokens"] - context["output_reserve"] - context["tool_reserve"]
        if available <= 0 or context["compaction_trigger"] > available:
            raise ValueError("Context reserves/trigger exceed the configured context budget")
        if config["provider"]["output_tokens"] > context["output_reserve"]:
            raise ValueError("Provider output tokens exceed the reserved output budget")
    providers = [config["provider"]]
    if "summary_provider" in config:
        providers.append(config["summary_provider"])
    for provider in providers:
        url = urlsplit(provider["base_url"])
        if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError("Provider URL must be an HTTP(S) endpoint without embedded credentials or query")
        if provider.get("credential_env") or provider.get("credential_file"):
            read_credential(provider)
    ids = [hook["id"] for hook in config["hooks"]]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate hook identity")
    selected = context.get("summary_hook_id")
    if selected and not any(hook["id"] == selected and hook["enabled"]
                            and hook["capability"] == "summary_provider" for hook in config["hooks"]):
        raise ValueError("Selected summary hook must be an enabled result provider")
    selection = config["summarizer"]["selection"]
    if selection["kind"] == "configured_local_model":
        if "summary_provider" not in config:
            raise ValueError("An explicit summarizer override requires private summary_provider configuration")
        if selection["provider_ref"] != "summary_provider":
            raise ValueError("The summarizer provider_ref must resolve to summary_provider")
        if selection["model_ref"] != config["summary_provider"]["model"]:
            raise ValueError("The summarizer model_ref must match the configured summary_provider model")
    elif "summary_provider" in config:
        raise ValueError("A summary_provider requires an explicit configured_local_model summarizer selection")
    if version >= 2:
        tools = config["tools"]
        if tools["inline_output_bytes"] > tools["max_output_bytes"]:
            raise ValueError("Inline output cannot exceed the configured capture budget")
        for name, argv in tools["runners"].items():
            if not name or not argv or any(not arg for arg in argv):
                raise ValueError("Runner bindings require a name and nonempty argument vector")
        assessment = config["continuity"]["assessment"]
        if version == 2 and assessment["enabled"] and assessment["output_tokens"] > context["output_reserve"]:
            raise ValueError("Assessment output exceeds the reserved output budget")
    config["workspace"] = str(workspace)
    config["state_dir"] = str(state)
    return config, contracts


def read_credential(provider):
    if provider.get("credential_env"):
        value = os.environ.get(provider["credential_env"])
        if not value:
            raise ValueError("Configured credential environment variable is unavailable")
        return value
    if provider.get("credential_file"):
        path = Path(provider["credential_file"]).expanduser()
        try:
            metadata = path.stat()
            if metadata.st_uid != os.getuid() or metadata.st_mode & 0o077:
                raise ValueError("Credential file must be private to its owner")
            value = path.read_text().rstrip("\r\n")
        except OSError:
            raise ValueError("Configured private credential file is unavailable") from None
        if not value:
            raise ValueError("Configured credential file is empty")
        return value
    return None
