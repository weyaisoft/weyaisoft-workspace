from ...privacy import canonical


async def execute(tools, arguments, started):
    offset = arguments.get("offset", 0)
    if offset and "expected_sha256" not in arguments:
        raise ValueError("Continuation requires expected_sha256 from the previous read")
    await started()
    value = await tools.snapshot(tools.path(arguments["path"]), offset)
    if arguments.get("expected_sha256", value["sha256"]) != value["sha256"]:
        raise ValueError("Stale file revision; read the current file again")
    tools.evidence.update(path=value["path"], after_sha256=value["sha256"])
    tools.evidence["artifact"] = tools.artifacts.put(value["text"], "partial" if value["next_offset"] else "complete")
    return "completed", canonical(value), None, value["next_offset"] is not None
