from ...privacy import canonical


async def execute(tools, arguments, started):
    path = tools.path(arguments["path"])
    data = arguments["content"].encode()
    if len(data) > tools.config["max_file_bytes"]:
        raise ValueError("File write exceeds configured byte budget")
    before = await tools.file_state(path)
    await started()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    tools.change(path, before, await tools.file_state(path))
    return "completed", canonical(tools.evidence), None, False
