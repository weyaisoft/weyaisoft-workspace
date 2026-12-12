import asyncio
import hashlib
import os
import uuid

from .contracts import load_config, read_credential
from .journal import Journal
from .privacy import Redactor, canonical
from .provider import LocalProvider
from .tools import Tools


class ContextExhausted(RuntimeError):
    pass


class Runtime:
    @classmethod
    async def open(cls, config_path, session_id=None, provider_factory=LocalProvider):
        config, contracts = load_config(config_path)
        self = cls()
        self.config, self.contracts = config, contracts
        providers = [config["provider"], config.get("summary_provider", {})]
        self.redactor = Redactor(read_credential(provider) for provider in providers)
        self.config_ref = hashlib.sha256(canonical(config).encode()).hexdigest()
        self.provider_factory = provider_factory
        self.provider = provider_factory(config["provider"])
        self.session_id = session_id or str(uuid.uuid4())
        self.journal = Journal(config["state_dir"], self.session_id, contracts, self.redactor)
        self.tools = Tools(config, contracts, self.redactor)
        self.hooks = None
        self.history = []
        self.history_refs = []
        self.context_ref = "initial-context"
        self.closed = False
        try:
            if any(hook["enabled"] for hook in config["hooks"]):
                from .hooks import HookManager
                self.hooks = HookManager(self)
            for event in self.journal.events:
                kind, payload = event["event_type"], event["payload"]
                if kind == "runtime.message.accepted" or kind == "runtime.tool.finished" or (
                    kind == "runtime.model.responded" and payload["purpose"] == "turn"
                ):
                    self.history.append(payload["message"])
                    self.history_refs.append([self.journal.reference(event)])
                elif kind == "runtime.compaction.committed":
                    self.history = payload["messages"]
                    self.history_refs = payload["message_sources"]
                    if len(self.history) != len(self.history_refs):
                        raise ValueError("Compaction source/context length mismatch")
                    self.context_ref = payload["new_context_ref"]
            await self.emit("runtime.session.resumed" if self.journal.events else "runtime.session.started",
                            {"config_ref": self.config_ref,
                             "workspace_ref": hashlib.sha256(config["workspace"].encode()).hexdigest(),
                             "context_epoch_id": self.context_ref})
            requested = {}
            finished = set()
            for message in self.history:
                requested.update({call["id"]: call for call in message.get("tool_calls", [])})
                if message["role"] == "tool":
                    finished.add(message["tool_call_id"])
            for call_id in requested.keys() - finished:
                await self.tool_result(call_id, "recovered-" + call_id, "unknown",
                                       "UNKNOWN: the previous tool outcome is unconfirmed. Do not automatically repeat it; inspect the workspace first.", None, "partial")
            return self
        except BaseException:
            self.journal.close()
            raise

    async def emit(self, kind, payload, schema="lifecycle_payload", **metadata):
        event = self.journal.append(kind, payload, schema, **metadata)
        if self.hooks and not kind.startswith("runtime.hook."):
            await self.hooks.observe(event)
        return event

    def source_refs(self, groups=None):
        result = {}
        for group in self.history_refs if groups is None else groups:
            for reference in group:
                result[(reference["journal_id"], reference["stream_id"], reference["event_id"])] = reference
        return list(result.values())

    def body(self, history=None, *, summary=False, provider_config=None):
        provider = provider_config or self.config["provider"]
        context = self.config["context"]
        body = {
            "model": provider["model"],
            "messages": [{"role": "system", "content": self.redactor.text(self.config["instructions"])}]
                        + (self.history if history is None else history),
            "max_tokens": context["summary_output_tokens"] if summary else provider["output_tokens"],
            "temperature": provider["temperature"], "stream": False,
        }
        definitions = self.tools.definitions()
        if "reasoning_effort" in provider:
            body["reasoning_effort"] = provider["reasoning_effort"]
        if definitions and not summary:
            body["tools"] = definitions
        return self.redactor.value(body)

    def estimate(self, body):
        return len(canonical(body).encode()) + self.config["context"]["protocol_overhead"]

    def fits(self, body):
        context = self.config["context"]
        return self.estimate(body) + body["max_tokens"] + context["tool_reserve"] <= context["limit_tokens"]

    async def request(self, body, purpose="turn", provider=None, source_refs=None):
        request_id = str(uuid.uuid4())
        self.contracts.validate("request_payload", {"request_id": request_id, "purpose": purpose,
            "config_ref": self.config_ref, "source_refs": self.source_refs() if source_refs is None else source_refs, "body": body})
        request = await self.emit("runtime.model.requested", {
            "request_id": request_id, "purpose": purpose, "config_ref": self.config_ref,
            "source_refs": self.source_refs() if source_refs is None else source_refs, "body": body,
        }, "request_payload")
        async def dispatched(digest):
            await self.emit("runtime.model.dispatched", {"request_id": request_id,
                "purpose": purpose, "serialized_sha256": digest}, "dispatch_payload",
                sources=[self.journal.reference(request)])
        message, usage = await (provider or self.provider).complete(body, on_dispatch=dispatched)
        message = self.redactor.value(message)
        self.contracts.validate("message", message)
        event = await self.emit("runtime.model.responded", {
            "request_id": request_id, "purpose": purpose, "message": message,
            "part_id": str(uuid.uuid4()), "usage": self.redactor.value(usage),
        }, "response_payload", actor="agent", actor_id="main-agent",
            sources=[self.journal.reference(request)])
        if purpose == "turn":
            self.last_response_event_id = event["event_id"]
            self.history.append(message)
            self.history_refs.append([self.journal.reference(event)])
        return message

    async def prepare(self):
        body = self.body()
        if self.config["context"]["auto_compact"] and self.estimate(body) > self.config["context"]["compaction_trigger"]:
            from .compaction import compact
            await compact(self)
            body = self.body()
        if not self.fits(body):
            raise ContextExhausted("Context exhausted; original history and previous context are retained")
        return body

    async def tool_result(self, call_id, attempt_id, status, output, exit_code, coverage):
        message = {"role": "tool", "tool_call_id": call_id,
                   "content": f"status={status}; exit_code={exit_code}; coverage={coverage}\n" + self.redactor.text(output)}
        event = await self.emit("runtime.tool.finished", {
            "call_id": call_id, "attempt_id": attempt_id, "status": status,
            "message": message, "part_id": str(uuid.uuid4()),
            "exit_code": exit_code, "coverage": coverage,
        }, "tool_result_payload", actor="tool", actor_id=call_id)
        self.history.append(message)
        self.history_refs.append([self.journal.reference(event)])

    async def run_turn(self, text):
        message = {"role": "user", "content": self.redactor.text(text)}
        original = {"message": {"role": "user", "content": text}, "part_id": str(uuid.uuid4())}
        accepted = await self.emit("runtime.message.accepted", original, "message_payload", actor="owner")
        self.history.append(message)
        self.history_refs.append([self.journal.reference(accepted)])
        await self.emit("runtime.turn.started", {"input_event_id": accepted["event_id"]})
        try:
            for _ in range(self.config["turn_max_requests"]):
                response = await self.request(await self.prepare())
                calls = response.get("tool_calls", [])
                if not calls:
                    if not response["content"]:
                        raise RuntimeError("Local model returned no answer or tool call")
                    await self.emit("runtime.turn.finished", {"output_event_id": self.last_response_event_id})
                    return response["content"]
                for call in calls:
                    attempt_id = str(uuid.uuid4())
                    intent = await self.emit("runtime.tool.requested", {
                        "call_id": call["id"], "attempt_id": attempt_id,
                        "name": call["function"]["name"], "arguments_json": call["function"]["arguments"],
                    }, "tool_request_payload", actor="agent", actor_id="main-agent")

                    async def started(call_id=call["id"], attempt=attempt_id, source=intent):
                        await self.emit("runtime.tool.started", {"call_id": call_id, "attempt_id": attempt},
                                        "tool_started_payload", sources=[self.journal.reference(source)])
                    try:
                        status, output, code, truncated = await self.tools.execute(
                            call["function"]["name"], call["function"]["arguments"], started)
                        await self.tool_result(call["id"], attempt_id, status, output, code,
                                               "truncated" if truncated else "complete" if status == "completed" else "partial")
                    except asyncio.CancelledError:
                        await self.tool_result(call["id"], attempt_id, "cancelled", "Tool cancelled", None, "partial")
                        raise
                    except (OSError, ValueError) as error:
                        await self.tool_result(call["id"], attempt_id, "failed", self.redactor.text(str(error)), None, "partial")
            raise RuntimeError("Turn reached the configured request budget; unfinished state is retained")
        except asyncio.CancelledError:
            await self.emit("runtime.turn.cancelled", {"reason": "cancelled"})
            raise
        except Exception as error:
            if not self.journal.failed:
                await self.emit("runtime.turn.failed", {"reason": self.redactor.text(str(error))})
            raise

    async def close(self):
        if not self.closed:
            try:
                if not self.journal.failed:
                    await self.emit("runtime.session.closed", {"context_epoch_id": self.context_ref})
            finally:
                self.journal.close()
                self.closed = True
