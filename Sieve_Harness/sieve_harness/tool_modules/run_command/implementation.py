import asyncio
import os
import shlex
import uuid

from ...artifacts import page
from ...privacy import canonical
from ...processes import capture, terminate


async def execute(tools, arguments, started):
    if ("command" in arguments) == ("runner" in arguments):
        raise ValueError("Supply exactly one of command or runner")
    if "runner" in arguments:
        argv = tools.config["runners"].get(arguments["runner"])
        if not argv:
            raise ValueError("Configured workspace runner is unavailable")
        command = shlex.join(argv)
    else:
        command = arguments["command"]
    environment = {key: value for key, value in os.environ.items()
                   if key not in tools.secret_env and not any(secret in value for secret in tools.redactor.secrets)}
    process = await asyncio.create_subprocess_shell(command, cwd=tools.workspace, env=environment,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True)
    tools.evidence["instance_id"] = str(uuid.uuid4())
    try:
        await started()
    except BaseException:
        await terminate(process, tools.config["kill_grace_seconds"])
        raise
    status, output, code, truncated = await capture(process, tools.redactor, tools.config["max_output_bytes"],
        tools.config["command_timeout_seconds"], tools.config["kill_grace_seconds"])
    artifact = tools.artifacts.put(output, "truncated" if truncated else "complete")
    tools.evidence["artifact"] = artifact
    inline = page(output.encode(), 0, tools.config["inline_output_bytes"])
    return status, canonical({**inline, "artifact": artifact}), code, truncated
