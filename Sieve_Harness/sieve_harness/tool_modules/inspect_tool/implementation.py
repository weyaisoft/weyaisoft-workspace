from ...privacy import canonical


async def execute(tools, arguments, started):
    await started()
    return "completed", canonical(tools.catalog.inspect(arguments.get("name"))), None, False
