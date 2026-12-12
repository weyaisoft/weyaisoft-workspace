import asyncio
import codecs
import os
from pathlib import Path

from .contracts import strict_json


TOOL_CONTRACTS = {"read_file": "read_args", "write_file": "write_args", "run_command": "command_args"}
DESCRIPTIONS = {
    "read_file": "Read a UTF-8 file in the workspace; use run_command to discover paths.",
    "write_file": "Create or replace a UTF-8 workspace file with the exact supplied content.",
    "run_command": "Run a command in the workspace and return observed output, status and exit code.",
}


class Tools:
    def __init__(self, config, contracts, redactor):
        self.workspace = Path(config["workspace"])
        self.config = config["tools"]
        self.contracts = contracts
        self.redactor = redactor
        self.secret_env = {provider["credential_env"] for provider in
                           [config["provider"], config.get("summary_provider", {})]
                           if provider.get("credential_env")}

    def definitions(self):
        schema = self.contracts.schemas["urn:sieve-harness:runtime:1"]
        return [{"type": "function", "function": {
            "name": name, "description": DESCRIPTIONS[name],
            "parameters": schema["$defs"][TOOL_CONTRACTS[name]],
        }} for name in self.config["enabled"]]

    def path(self, value):
        path = (self.workspace / value).resolve()
        if not path.is_relative_to(self.workspace):
            raise ValueError("File path must stay inside the workspace")
        return path

    async def execute(self, name, arguments_json, started):
        if name not in self.config["enabled"]:
            raise ValueError("Tool is unavailable")
        arguments = strict_json(arguments_json)
        self.contracts.validate(TOOL_CONTRACTS[name], arguments)
        limit = self.config["max_file_bytes"]
        if name == "read_file":
            path = self.path(arguments["path"])
            await started()
            lookahead = max((len(value.encode()) for value in self.redactor.secrets), default=0)
            with path.open("rb") as source:
                data = source.read(limit + lookahead + 1)
                at_end = not source.read(1)
            text = codecs.getincrementaldecoder("utf-8")().decode(data, final=at_end)
            safe = self.redactor.text(text)
            captured = codecs.getincrementaldecoder("utf-8")().decode(safe.encode()[:limit], final=False)
            return "completed", captured, None, len(data) > limit
        if name == "write_file":
            path = self.path(arguments["path"])
            data = arguments["content"].encode()
            if len(data) > limit:
                raise ValueError("File write exceeds configured byte budget")
            await started()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            return "completed", "Wrote " + str(path.relative_to(self.workspace)), None, False
        from .processes import capture, terminate
        environment = {key: value for key, value in os.environ.items()
                       if key not in self.secret_env and not any(secret in value for secret in self.redactor.secrets)}
        process = await asyncio.create_subprocess_shell(
            arguments["command"], cwd=self.workspace, env=environment,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            start_new_session=True)
        try:
            await started()
        except BaseException:
            await terminate(process, self.config["kill_grace_seconds"])
            raise
        return await capture(process, self.redactor, self.config["max_output_bytes"],
                             self.config["command_timeout_seconds"], self.config["kill_grace_seconds"])
