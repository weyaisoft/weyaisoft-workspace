import asyncio
import importlib
import inspect
import os
import uuid
from contextlib import suppress

from .contracts import strict_json
from .privacy import canonical
from .processes import capture


class HookManager:
    def __init__(self, runtime):
        self.runtime = runtime
        self.enabled = [hook for hook in runtime.config["hooks"] if hook["enabled"]]

    async def observe(self, event):
        for hook in self.enabled:
            if hook["capability"] == "observer" and (
                "*" in hook["events"] or event["event_type"] in hook["events"]
            ):
                await self.call(hook, event)

    async def provide(self, identity, event, request):
        hook = next(hook for hook in self.enabled if hook["id"] == identity)
        result = await self.call(hook, event, request)
        if result["status"] != "completed" or "proposal" not in result:
            raise ValueError("Selected summary hook did not return a valid candidate")
        proposal = result["proposal"]
        if proposal["compaction_id"] != request["compaction_id"] or proposal["source_snapshot_ref"] != request["source_snapshot_ref"]:
            raise ValueError("Summary hook candidate does not match the source transaction")
        return proposal

    async def call(self, hook, event, request=None):
        with self.runtime.operation("hook", references={"hook_id": hook["id"]}) as operation:
            result = await self._call(hook, event, request)
            if operation is not None:
                operation.status = result["status"]
            return result

    async def _call(self, hook, event, request=None):
        runtime = self.runtime
        invocation = {
            "schema_version": 1, "protocol_version": 1,
            "invocation_id": str(uuid.uuid4()), "attempt_id": str(uuid.uuid4()),
            "hook_id": hook["id"], "capability": hook["capability"], "event": event,
        }
        if request is not None:
            invocation["request"] = request
        invocation = runtime.redactor.value(invocation)
        runtime.contracts.validate("hook_invocation", invocation)
        identity = {key: invocation[key] for key in ("hook_id", "invocation_id", "attempt_id")}
        await runtime.emit("runtime.hook.invoked", identity, "hook_payload")
        result = {"schema_version": 1, "protocol_version": 1, **identity, "status": "failed"}
        cancelled = False
        try:
            execution = hook["execution"]
            if execution["kind"] == "internal":
                module = importlib.import_module(execution["module"])
                function = getattr(module, execution["entrypoint"])
                if not inspect.iscoroutinefunction(function):
                    raise ValueError("Internal hooks must expose an asynchronous entrypoint")
                result = await asyncio.wait_for(function(invocation), hook["timeout_seconds"])
                if len(canonical(result).encode()) > hook["max_output_bytes"]:
                    raise ValueError("Internal hook output exceeds its configured budget")
            else:
                environment = {key: os.environ[key] for key in execution["environment_allowlist"]
                               if key in os.environ and not any(secret in os.environ[key] for secret in runtime.redactor.secrets)}
                process = await asyncio.create_subprocess_exec(
                    *execution["argv"], cwd=runtime.config["workspace"], env=environment,
                    stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE, start_new_session=True)

                async def diagnostics():
                    output = bytearray()
                    filter_stream = runtime.redactor.stream()
                    while chunk := await process.stderr.read(4096):
                        safe = filter_stream.feed(chunk)
                        output.extend(safe[:max(0, hook["max_output_bytes"] - len(output))])
                    safe = filter_stream.feed(b"", final=True)
                    output.extend(safe[:max(0, hook["max_output_bytes"] - len(output))])
                    return output.decode("utf-8", errors="replace")

                diagnostic_task = asyncio.create_task(diagnostics())
                try:
                    status, output, code, truncated = await capture(
                        process, runtime.redactor, hook["max_output_bytes"],
                        hook["timeout_seconds"], runtime.config["tools"]["kill_grace_seconds"],
                        (canonical(invocation) + "\n").encode())
                    diagnostic = await diagnostic_task
                    if status != "completed":
                        result.update(status=status, error=runtime.redactor.text(f"External hook exit {code}: {diagnostic}"))
                    elif truncated:
                        raise ValueError("External hook output was truncated")
                    else:
                        result = strict_json(output)
                finally:
                    if not diagnostic_task.done():
                        diagnostic_task.cancel()
                        with suppress(asyncio.CancelledError):
                            await diagnostic_task
            result = runtime.redactor.value(result)
            runtime.contracts.validate("hook_result", result)
            if any(result[key] != value for key, value in identity.items()):
                raise ValueError("Hook output has mismatched invocation identity")
            if hook["capability"] == "observer" and "proposal" in result:
                raise ValueError("Observer cannot return a provider proposal")
            if hook["capability"] == "summary_provider" and result["status"] == "completed" and "proposal" not in result:
                raise ValueError("Summary provider must return a proposal")
        except asyncio.CancelledError:
            result = {"schema_version": 1, "protocol_version": 1, **identity,
                      "status": "cancelled", "error": "cancelled"}
            cancelled = True
        except TimeoutError:
            result = {"schema_version": 1, "protocol_version": 1, **identity,
                      "status": "timed_out", "error": "Hook timed out"}
        except Exception as error:
            result = {"schema_version": 1, "protocol_version": 1, **identity,
                      "status": "failed", "error": runtime.redactor.text(str(error))}
        runtime.contracts.validate("hook_result", result)
        await runtime.emit("runtime.hook.finished", {**identity, "status": result["status"], "result": result}, "hook_payload")
        if cancelled:
            raise asyncio.CancelledError()
        return result
