from ...privacy import canonical


async def execute(tools, arguments, started):
    await started()
    value = tools.artifacts.read(arguments["artifact_id"], arguments.get("offset", 0), tools.config["inline_output_bytes"])
    return "completed", canonical(value), None, value["next_offset"] is not None
