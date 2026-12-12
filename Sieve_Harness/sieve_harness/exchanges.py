def plan_compaction(messages, recent_exchanges):
    if type(recent_exchanges) is not int or recent_exchanges < 1:
        raise ValueError("Exchange retention must be a positive integer")
    calls, results, complete = {}, set(), []
    summaries = []
    for index, message in enumerate(messages):
        role = message["role"]
        if role == "system":
            summaries.append(index)
        elif role == "assistant":
            requested = message.get("tool_calls", [])
            if not requested:
                complete.append([index])
                continue
            group = {"indices": [index], "pending": set()}
            for call in requested:
                identity = call["id"]
                if identity in calls or identity in results:
                    raise ValueError("Ambiguous tool call identity")
                calls[identity] = group
                group["pending"].add(identity)
        elif role == "tool":
            identity = message["tool_call_id"]
            if identity in results:
                raise ValueError("Duplicate tool result identity")
            results.add(identity)
            group = calls.get(identity)
            if group is not None:
                group["indices"].append(index)
                group["pending"].remove(identity)
                if not group["pending"]:
                    complete.append(group["indices"])
        elif role != "user":
            raise ValueError("Unsupported compaction message role")
    removed = complete[:-recent_exchanges]
    if not removed:
        return None
    groups = [[index] for index in summaries] + removed
    groups.sort(key=lambda group: group[0])
    older = sorted(index for group in groups for index in group)
    selected = set(older)
    return {"older_indices": older,
            "retained_indices": [index for index in range(len(messages)) if index not in selected],
            "source_groups": groups}
