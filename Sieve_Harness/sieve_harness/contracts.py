import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource


ROOT = Path(__file__).resolve().parents[1]
RUNTIME = "urn:sieve-harness:runtime:1#/$defs/"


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

    def validate(self, name, value):
        reference = name if name.startswith("urn:") else RUNTIME + name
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
    contracts.validate("config", config)
    workspace = Path(config["workspace"]).expanduser().resolve()
    state = Path(config["state_dir"]).expanduser().resolve()
    if not workspace.is_dir():
        raise ValueError("Workspace must be an existing directory")
    if state.is_relative_to(workspace):
        raise ValueError("Private state must be outside the workspace")
    context = config["context"]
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
