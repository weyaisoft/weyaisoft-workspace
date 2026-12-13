import asyncio
import hashlib
import os
import uuid
from contextlib import nullcontext

from .contracts import BUDGET, COUNTED, EXTENSION, OBSERVATIONS, load_config, read_credential
from .journal import Journal
from .privacy import Redactor, canonical
from .provider import LocalProvider, ProviderError


class ContextExhausted(RuntimeError):
    pass


class Runtime:
    @classmethod
    async def open(cls, config_path, session_id=None, provider_factory=LocalProvider, counter_factory=None, event_sink=None):
        config, contracts = load_config(config_path)
        self = cls()
        self.config, self.contracts = config, contracts
        self.event_sink = event_sink
        providers = [config["provider"], config.get("summary_provider", {})]
        self.redactor = Redactor(read_credential(provider) for provider in providers)
        self.config_ref = hashlib.sha256(canonical(config).encode()).hexdigest()
        self.provider_factory = provider_factory
        self.provider = provider_factory(config["provider"])
        self.counter_factory = counter_factory
        self.counters, self.measurements = {}, {}
        self.session_id = session_id or str(uuid.uuid4())
        self.journal = Journal(config["state_dir"], self.session_id, contracts, self.redactor)
        self.context = None
        self.assessor = None
        self.hooks = None
        self.history = []
        self.history_refs = []
        self.context_ref = "initial-context"
        self.closed = False
        self.turn_active = False
        self.timing = None
        try:
            if config["schema_version"] >= 5 and config["observability"]["timing"]:
                from .timing import Timing
                self.timing = Timing(self.journal)
            if config["schema_version"] >= 2:
                from .toolset import WorkspaceTools
                self.tools = WorkspaceTools(config, contracts, self.redactor, self.journal.path)
                from .context import SourceContext
                self.context = SourceContext(self)
                if config["continuity"]["assessment"]["enabled"]:
                    from .assessment import LocalSummaryAssessor
                    self.assessor = LocalSummaryAssessor()
            else:
                from .tools import Tools
                self.tools = Tools(config, contracts, self.redactor)
            if any(hook["enabled"] for hook in config["hooks"]):
                from .hooks import HookManager
                self.hooks = HookManager(self)
            for event in self.journal.events:
                kind, payload = event["event_type"], event["payload"]
                if kind == "runtime.message.accepted" or kind == "runtime.tool.finished" or (
                    kind == "runtime.model.responded" and payload["purpose"] == "turn"
                    and payload.get("finish_reason") != "length"
                ):
                    self.history.append(payload["message"])
                    self.history_refs.append([self.journal.reference(event)])
                elif kind == "runtime.compaction.committed":
                    self.history = payload["messages"]
                    self.history_refs = payload["message_sources"]
                    if len(self.history) != len(self.history_refs):
                        raise ValueError("Compaction source/context length mismatch")
                    self.context_ref = payload["new_context_ref"]
                elif kind == "runtime.context.restored":
                    self.history, self.history_refs = payload["messages"], payload["message_sources"]
                    if len(self.history) != len(self.history_refs):
                        raise ValueError("Restored source/context length mismatch")
                    self.context_ref = payload["context_ref"]
            await self.emit("runtime.session.resumed" if self.journal.events else "runtime.session.started",
                            {"config_ref": self.config_ref,
                             "workspace_ref": hashlib.sha256(config["workspace"].encode()).hexdigest(),
                             "context_epoch_id": self.context_ref})
            self.call_ids = {call["id"] for event in self.journal.events
                             if event["event_type"] == "runtime.model.responded" and event["payload"]["purpose"] == "turn"
                             for call in event["payload"]["message"].get("tool_calls", [])}
            requested = {}
            for message in self.history:
                requested.update({call["id"]: call for call in message.get("tool_calls", [])})
                if message["role"] == "tool":
                    requested.pop(message["tool_call_id"], None)
            for call_id in requested:
                self.active_tool_name = requested[call_id]["function"]["name"]
                prior = next((event["payload"] for event in reversed(self.journal.events)
                              if event["event_type"] == "runtime.tool.requested" and event["payload"]["call_id"] == call_id), {})
                await self.tool_result(call_id, prior.get("attempt_id", "recovered-" + call_id), "unknown",
                                       "UNKNOWN: the previous tool outcome is unconfirmed. Do not automatically repeat it; inspect the workspace first.", None, "partial")
            return self
        except BaseException:
            self.journal.close()
            raise

    async def emit(self, kind, payload, schema="lifecycle_payload", **metadata):
        event = self.journal.append(kind, payload, schema, **metadata)
        if self.hooks and not kind.startswith("runtime.hook."):
            await self.hooks.observe(event)
        if self.event_sink is not None:
            await self.event_sink(event)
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
        if body["max_tokens"] is None:
            body.pop("max_tokens")
        if self.context and not summary:
            body["messages"] = body["messages"][:1] + self.context.messages() + body["messages"][1:]
        definitions = self.tools.definitions()
        if "reasoning_effort" in provider:
            body["reasoning_effort"] = provider["reasoning_effort"]
        if not summary and "response_format" in provider:
            body["response_format"] = provider["response_format"]
        if definitions and not summary:
            body["tools"] = definitions
        return self.redactor.value(body)

    def estimate(self, body):
        return len(canonical(body).encode()) + self.config["context"].get("protocol_overhead", 0)

    def fits(self, body):
        if self.config["schema_version"] >= 3:
            return True
        context = self.config["context"]
        return self.estimate(body) + body["max_tokens"] + context["tool_reserve"] <= context["limit_tokens"]

    async def measure(self, body, purpose="turn", provider=None, source_refs=None):
        from .context_budget import measure
        with self.operation("token_count", purpose):
            return await measure(self, body, purpose, provider, source_refs)

    def operation(self, kind, purpose=None, references=None):
        return self.timing.operation(kind, purpose, references or {}) if self.timing else nullcontext()

    async def checked_fit(self, body, purpose="candidate", provider=None, source_refs=None):
        if self.config["schema_version"] < 4 or not self.config["context"]["auto_compact"]:
            return self.fits(body)
        measured = await self.measure(body, purpose, provider, source_refs)
        return measured["input_tokens"] < measured["capacity_tokens"]

    async def request(self, body, purpose="turn", provider=None, source_refs=None):
        state = {"request_id": str(uuid.uuid4()), "requested": False, "phase": "before_dispatch"}
        status, error_code = "completed", None
        try:
            return await self._request(body, purpose, provider, source_refs, state)
        except asyncio.CancelledError:
            status, error_code = "cancelled", "cancelled"
            raise
        except Exception as error:
            status = "failed"
            error_code = getattr(error, "code", None)
            if not isinstance(error_code, str) or error_code not in {"timeout", "context_length_exceeded", "output_length_exceeded", "model_not_found", "structured_output_failed"}:
                error_code = "timeout" if isinstance(error, TimeoutError) else "request_failed"
            raise
        finally:
            if self.config["schema_version"] >= 5 and state["requested"] and not self.journal.failed:
                self.journal.append("runtime.request.finished", {"request_id": state["request_id"],
                    "purpose": purpose, "status": status, "phase": state["phase"], "error_code": error_code},
                    OBSERVATIONS + "request_finished")

    async def _request(self, body, purpose, provider, source_refs, state):
        measurement = None
        if self.config["schema_version"] >= 4 and self.config["context"]["auto_compact"]:
            counter = self.counters.get(id(provider or self.provider))
            if counter is not None and counter.invalid:
                raise ProviderError("Token counter is invalid; revalidation is required")
            digest = hashlib.sha256(canonical(body).encode()).hexdigest()
            measurement = self.measurements.get((id(provider or self.provider), digest))
            if measurement is None:
                measurement = await self.measure(body, purpose, provider, source_refs)
            if measurement["input_tokens"] >= measurement["capacity_tokens"]:
                raise ContextExhausted("Counted context exhausted; original history and previous context are retained")
        request_id = state["request_id"]
        if self.config["schema_version"] >= 3:
            await self.emit("runtime.context.budgeted", {"request_id": request_id,
                "accounting": "provider_counted" if self.config["schema_version"] >= 4 else "provider_managed",
                "serialized_request_bytes": len(canonical(body).encode()),
                "advertised_context_tokens": self.config["context"].get("advertised_context_tokens"),
                "output_limit_tokens": body.get("max_tokens")},
                (COUNTED if self.config["schema_version"] >= 4 else BUDGET) + "budget_payload")
        sources = self.source_refs() if source_refs is None else source_refs
        if self.context and purpose == "turn":
            sources = list({canonical(reference): reference for reference in sources + self.context.references()}.values())
            await self.emit("runtime.context.composed", {"request_id": request_id,
                "context_epoch_id": self.context_ref, "serialized_sha256": hashlib.sha256(canonical(body).encode()).hexdigest(),
                "selections": self.context.manifest(), "active_paths": sorted(self.context.paths)}, EXTENSION + "composition_payload")
        def schema(name):
            if self.config["schema_version"] >= 3 and name in {"request_payload", "response_payload"}:
                return BUDGET + name
            return EXTENSION + name if self.config["schema_version"] >= 2 else name
        self.contracts.validate(schema("request_payload"), {"request_id": request_id, "purpose": purpose,
            "config_ref": self.config_ref, "source_refs": sources, "body": body})
        state["requested"] = True
        request = await self.emit("runtime.model.requested", {
            "request_id": request_id, "purpose": purpose, "config_ref": self.config_ref,
            "source_refs": sources, "body": body,
        }, schema("request_payload"))
        async def dispatched(digest):
            state["phase"] = "dispatched"
            await self.emit("runtime.model.dispatched", {"request_id": request_id,
                "purpose": purpose, "serialized_sha256": digest}, schema("dispatch_payload"),
                sources=[self.journal.reference(request)])
            if self.context and purpose == "turn":
                self.context.moments = {"request"}
        with self.operation("provider_request", purpose, {"request_id": request_id}):
            message, usage = await (provider or self.provider).complete(body, on_dispatch=dispatched)
        state["phase"] = "response_received"
        if measurement is not None:
            reported = usage.get("prompt_tokens") if isinstance(usage, dict) else None
            if type(reported) is not int or reported < 0:
                reported = None
            status = "missing" if reported is None else "matched" if reported == measurement["input_tokens"] else "mismatch"
            await self.emit("runtime.context.count_compared", {"request_id": request_id,
                "measurement_id": measurement["measurement_id"], "counted_tokens": measurement["input_tokens"],
                "reported_tokens": reported, "status": status}, COUNTED + "comparison_payload")
            if status == "mismatch":
                self.counters[id(provider or self.provider)].invalid = True
        message = self.redactor.value(message)
        self.contracts.validate("message", message)
        aliases = []
        if purpose == "turn" and self.config["schema_version"] >= 2:
            for call in message.get("tool_calls", []):
                if call["id"] in self.call_ids:
                    provider_id = call["id"]
                    call["id"] = str(uuid.uuid4())
                    aliases.append({"call_id": call["id"], "provider_call_id": provider_id})
                self.call_ids.add(call["id"])
        payload = {
            "request_id": request_id, "purpose": purpose, "message": message,
            "part_id": str(uuid.uuid4()), "usage": self.redactor.value(usage),
        }
        if self.config["schema_version"] >= 3:
            payload["finish_reason"] = getattr(provider or self.provider, "last_finish_reason", None)
        if aliases:
            payload["call_aliases"] = aliases
        event = await self.emit("runtime.model.responded", payload, schema("response_payload"), actor="agent", actor_id="main-agent",
            derived=self.config["schema_version"] >= 2,
            sources=[self.journal.reference(request)])
        if payload.get("finish_reason") == "length":
            raise ProviderError("Provider output reached its reported limit; incomplete response was retained only as evidence",
                                code="output_length_exceeded")
        if purpose == "turn":
            self.last_response_event_id = event["event_id"]
            self.history.append(message)
            self.history_refs.append([self.journal.reference(event)])
        return message

    async def prepare(self):
        if self.context:
            with self.operation("context"):
                await self.context.refresh()
        body = self.body()
        if self.config["schema_version"] >= 4 and self.config["context"]["auto_compact"]:
            while True:
                measured = await self.measure(body)
                current = self.body()
                if current == body:
                    break
                body = current
            if measured["input_tokens"] + measured["headroom_tokens"] >= measured["capacity_tokens"]:
                from .compaction import compact
                await compact(self)
                if self.context:
                    await self.context.refresh()
                body = self.body()
            if not await self.checked_fit(body, "turn"):
                raise ContextExhausted("Counted context exhausted; original history and previous context are retained")
        if self.config["schema_version"] < 3 and self.config["context"]["auto_compact"] and self.estimate(body) > self.config["context"]["compaction_trigger"]:
            from .compaction import compact
            await compact(self)
            if self.context:
                await self.context.refresh()
            body = self.body()
        if not self.fits(body):
            raise ContextExhausted("Context exhausted; original history and previous context are retained")
        return body

    async def next_response(self):
        previous = list(self.history), list(self.history_refs), self.context_ref, self.journal.sequence
        body = await self.prepare()
        try:
            return await self.request(body)
        except ProviderError as error:
            if self.config["schema_version"] < 3 or error.code != "context_length_exceeded":
                raise
        if not self.config["context"]["auto_compact"]:
            raise ContextExhausted("Service context exhausted; original history is retained")
        if self.context_ref == previous[2]:
            from .compaction import compact
            if not await compact(self):
                raise ContextExhausted("Service context exhausted; compaction did not replace the previous context")
            body = await self.prepare()
            try:
                return await self.request(body)
            except ProviderError as error:
                if error.code != "context_length_exceeded":
                    raise
        messages, references, epoch, cutoff = previous
        for event in self.journal.events:
            if event["seq"] > cutoff and event["event_type"] == "runtime.message.accepted":
                messages.append(event["payload"]["message"])
                references.append([self.journal.reference(event)])
        restored = {"context_ref": epoch, "messages": messages, "message_sources": references,
                    "reason": "provider_rejected_compacted_context"}
        restored_event = self.journal.append("runtime.context.restored", restored, BUDGET + "restored_payload")
        self.history, self.history_refs, self.context_ref = messages, references, epoch
        if self.hooks:
            await self.hooks.observe(restored_event)
        raise ContextExhausted("Service rejected compacted context; previous context and original history are retained")

    async def tool_result(self, call_id, attempt_id, status, output, exit_code, coverage):
        message = {"role": "tool", "tool_call_id": call_id,
                   "content": f"status={status}; exit_code={exit_code}; coverage={coverage}\n" + self.redactor.text(output)}
        payload = {
            "call_id": call_id, "attempt_id": attempt_id, "status": status,
            "message": message, "part_id": str(uuid.uuid4()),
            "exit_code": exit_code, "coverage": coverage,
        }
        schema = "tool_result_payload"
        if self.config["schema_version"] >= 2:
            payload["evidence"] = self.tools.evidence or {"tool": getattr(self, "active_tool_name", "unknown"), "manifest_revision": "unavailable"}
            schema = EXTENSION + schema
        intent = next((event for event in reversed(self.journal.events)
                       if event["event_type"] == "runtime.tool.requested" and
                       event["payload"]["call_id"] == call_id and event["payload"]["attempt_id"] == attempt_id), None)
        event = await self.emit("runtime.tool.finished", payload, schema, actor="tool", actor_id=call_id,
                                sources=[self.journal.reference(intent)] if intent else [])
        self.history.append(message)
        self.history_refs.append([self.journal.reference(event)])

    async def accept_input(self, text):
        message = {"role": "user", "content": self.redactor.text(text)}
        original = {"message": {"role": "user", "content": text}, "part_id": str(uuid.uuid4())}
        accepted = await self.emit("runtime.message.accepted", original, "message_payload", actor="owner")
        self.history.append(message)
        self.history_refs.append([self.journal.reference(accepted)])
        return accepted

    async def run_turn(self, text):
        if self.turn_active:
            raise RuntimeError("A turn is already active; queue new input through accept_input")
        self.turn_active = True
        try:
            with self.operation("turn", "turn"):
                return await self._run_turn(text)
        finally:
            self.turn_active = False
            if self.config["schema_version"] >= 5 and self.config["observability"]["diagnostics"] and not self.journal.failed:
                try:
                    from .diagnostics import findings
                    from .operational_stats import build_report
                    from .stats_reader import read_session
                    snapshot = read_session(self.journal.path, self.contracts)
                    payload = {"findings": findings(build_report(snapshot, self.contracts), snapshot)}
                    self.contracts.validate(OBSERVATIONS + "diagnostic_result", payload)
                except Exception:
                    payload = {"findings": [{"kind": "insufficient_evidence", "evidence_refs": [],
                        "message_code": "diagnostics_unavailable", "next_action": "inspect_retained_observations"}]}
                self.journal.append("runtime.diagnostics.reported", payload, OBSERVATIONS + "diagnostic_result")

    async def _run_turn(self, text):
        accepted = await self.accept_input(text)
        await self.emit("runtime.turn.started", {"input_event_id": accepted["event_id"]})
        try:
            requests = 0
            while self.config["turn_max_requests"] is None or requests < self.config["turn_max_requests"]:
                response = await self.next_response()
                requests += 1
                calls = response.get("tool_calls", [])
                if not calls:
                    if not response["content"]:
                        raise RuntimeError("Local model returned no answer or tool call")
                    await self.emit("runtime.turn.finished", {"output_event_id": self.last_response_event_id})
                    return response["content"]
                for call in calls:
                    self.active_tool_name = call["function"]["name"]
                    if self.context:
                        self.tools.evidence = None
                        self.context.discover(call["function"]["arguments"], call["function"]["name"])
                    attempt_id = str(uuid.uuid4())
                    intent = await self.emit("runtime.tool.requested", {
                        "call_id": call["id"], "attempt_id": attempt_id,
                        "name": call["function"]["name"], "arguments_json": call["function"]["arguments"],
                    }, "tool_request_payload", actor="agent", actor_id="main-agent",
                        sources=[self.journal.reference(self.journal.by_id[self.last_response_event_id])])

                    async def started(call_id=call["id"], attempt=attempt_id, source=intent):
                        await self.emit("runtime.tool.started", {"call_id": call_id, "attempt_id": attempt},
                                        "tool_started_payload", sources=[self.journal.reference(source)])
                    try:
                        with self.operation("tool_attempt", references={"call_id": call["id"], "attempt_id": attempt_id}) as operation:
                            status, output, code, truncated = await self.tools.execute(
                                call["function"]["name"], call["function"]["arguments"], started)
                            if operation is not None:
                                operation.status = status
                        if self.context:
                            self.context.paths.update((self.tools.evidence or {}).get("paths", []))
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
