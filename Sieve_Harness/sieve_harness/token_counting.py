import copy

from .provider import ProviderError


def messages_request(body):
    messages = copy.deepcopy(body["messages"])
    format = body.get("response_format", {}).get("type")
    if format == "json_object":
        directive = (
            "OUTPUT FORMAT REQUIREMENT: Return exactly one JSON object matching the JSON Schema below. "
            "No Markdown, headings, code fences, commentary, or text outside the JSON. "
            "Use every required field, correct types, and only allowed fields. "
            "Put all requested writing inside the appropriate JSON string fields.\nJSON Schema:\n"
            '{"type":"object"}'
        )
        if body.get("tools"):
            directive += (
                "\nThis applies only to your final answer. To use a tool, call it as usual; the JSON object is "
                "what you write once you are done with the tools."
            )
        if messages and messages[0]["role"] == "system":
            messages[0]["content"] = (messages[0]["content"] or "") + "\n\n" + directive
        else:
            messages.insert(0, {"role": "system", "content": directive})
    elif format not in (None, "text"):
        raise ProviderError("Token counter does not support this output format")
    converted = []
    for message in messages:
        if message["role"] == "tool":
            converted.append({"role": "user", "content": [{"type": "tool_result",
                "tool_use_id": message["tool_call_id"], "content": message["content"]}]})
        elif message.get("tool_calls"):
            parts = [{"type": "text", "text": message["content"]}] if message.get("content") else []
            parts += [{"type": "tool_use", "id": call["id"], "name": call["function"]["name"],
                       "input": call["function"]["arguments"]} for call in message["tool_calls"]]
            converted.append({"role": "assistant", "content": parts})
        else:
            converted.append({"role": message["role"], "content": message["content"] or ""})
    result = {"model": body["model"], "messages": converted,
              "tools": [{"name": tool["function"]["name"],
                         "description": tool["function"].get("description", ""),
                         "input_schema": tool["function"]["parameters"]} for tool in body.get("tools", [])]}
    effort = body.get("reasoning_effort")
    if effort == "none":
        result["thinking"] = {"type": "disabled"}
    elif effort:
        result["output_config"] = {"effort": effort}
    return result


class StrataCounter:
    revision = "strata-messages-0.1.76-1"

    def __init__(self, provider, config):
        self.provider, self.config = provider, config
        self.capacity = None
        self.service_capacity = None
        self.invalid = False

    async def count(self, body):
        if self.invalid:
            raise ProviderError("Token counter disagreed with provider usage; revalidation is required")
        if self.capacity is None:
            props = await self.provider.json_request("GET", "/props", root=True)
            if props.get("build_info") != "Strata 0.1.76":
                raise ProviderError("Token counter has not validated this service build")
            models = await self.provider.json_request("GET", "/models")
            capacities = [model.get("meta", {}).get("n_ctx") for model in models.get("data", [])
                          if model.get("id") == body["model"]]
            if len(capacities) != 1 or type(capacities[0]) is not int or capacities[0] <= 0:
                raise ProviderError("Selected model has no usable context capacity")
            selected = self.config["context_window_tokens"]
            self.service_capacity = capacities[0]
            if selected is not None and selected > capacities[0]:
                raise ProviderError("Configured context window exceeds service capacity")
            self.capacity = capacities[0] if selected is None else selected
        response = await self.provider.json_request("POST", "/messages/count_tokens", messages_request(body))
        count = response.get("input_tokens")
        if type(count) is not int or count < 0:
            raise ProviderError("Token counter returned no usable input count")
        return count, self.capacity


def counter_for(provider, config):
    if config["counter"] != "strata_messages_0_1_76":
        raise ProviderError("Unsupported token counter")
    return StrataCounter(provider, config)
