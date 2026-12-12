import hashlib
import uuid

from .contracts import COUNTED
from .privacy import canonical
from .provider import ProviderError


async def measure(runtime, body, purpose="turn", provider=None, source_refs=None):
    provider = provider or runtime.provider
    if id(provider) not in runtime.counters:
        factory = runtime.counter_factory
        if factory is None:
            from .token_counting import counter_for
            factory = counter_for
        counter = factory(provider, runtime.config["context"])
        measurements = {event["payload"]["measurement_id"]: event["payload"] for event in runtime.journal.events
                        if event["event_type"] == "runtime.context.counted"}
        for event in runtime.journal.events:
            if event["event_type"] == "runtime.context.count_compared" and event["payload"]["status"] == "mismatch":
                measured = measurements.get(event["payload"]["measurement_id"], {})
                if measured.get("config_ref") == runtime.config_ref and measured.get("counter_ref") == counter.revision:
                    counter.invalid = True
        runtime.counters[id(provider)] = counter
    counter = runtime.counters[id(provider)]
    count, capacity = await counter.count(body)
    if type(count) is not int or type(capacity) is not int or not 0 <= count or capacity <= 0:
        raise ProviderError("Token counter returned invalid capacity or input count")
    reserve = runtime.config["context"]["headroom_tokens"]
    if reserve is None:
        completions, growth, previous = [1], [0], None
        requests = {event["payload"]["request_id"]: event["payload"] for event in runtime.journal.events
                    if event["event_type"] == "runtime.model.requested"}
        for event in runtime.journal.events:
            if event["event_type"] != "runtime.model.responded":
                continue
            payload = event["payload"]
            request = requests.get(payload["request_id"], {})
            if request.get("config_ref") != runtime.config_ref or request.get("body", {}).get("model") != body["model"]:
                continue
            usage = payload.get("usage", {})
            completion, prompt = usage.get("completion_tokens"), usage.get("prompt_tokens")
            if type(completion) is int and completion >= 0:
                completions.append(completion)
            if request.get("purpose") == "turn" and type(prompt) is int and prompt >= 0:
                if previous is not None:
                    growth.append(max(0, prompt - previous))
                previous = prompt
        if purpose == "turn" and previous is not None:
            growth.append(max(0, count - previous))
        reserve = max(completions) + max(growth)
    reserve = max(reserve, body.get("max_tokens", 0))
    sources = runtime.source_refs() if source_refs is None else source_refs
    if runtime.context and purpose in {"turn", "candidate"}:
        sources = list({canonical(ref): ref for ref in sources + runtime.context.references()}.values())
    payload = {"measurement_id": str(uuid.uuid4()), "config_ref": runtime.config_ref,
        "serialized_sha256": hashlib.sha256(canonical(body).encode()).hexdigest(),
        "purpose": purpose, "counter_ref": counter.revision, "input_tokens": count,
        "capacity_tokens": capacity, "headroom_tokens": reserve,
        "capacity_source": "service" if runtime.config["context"]["context_window_tokens"] is None else "configured",
        "service_capacity_tokens": getattr(counter, "service_capacity", None), "source_refs": sources}
    await runtime.emit("runtime.context.counted", payload, COUNTED + "count_payload")
    runtime.measurements[(id(provider), payload["serialized_sha256"])] = payload
    return payload
