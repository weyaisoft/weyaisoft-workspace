import hashlib
import os
import tempfile

from ...privacy import canonical


async def execute(tools, arguments, started):
    path = tools.path(arguments["path"])
    before = await tools.file_state(path)
    if before is None:
        raise ValueError("Precise edit requires an existing file")
    if before["size"] > tools.config["max_file_bytes"]:
        raise ValueError("Precise edit exceeds configured file budget; use a workspace command for larger files")
    if before["sha256"] != arguments["expected_sha256"]:
        raise ValueError("Stale file revision; read before retrying edit_file")
    text = before["captured"].decode("utf-8")
    if text.count(arguments["old_text"]) != 1:
        raise ValueError("Edit requires exactly one old_text occurrence; no file was changed")
    after = text.replace(arguments["old_text"], arguments["new_text"], 1).encode()
    if len(after) > tools.config["max_file_bytes"]:
        raise ValueError("Edited content exceeds the configured file budget")
    await started()
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=".sieve-edit-")
    try:
        with os.fdopen(fd, "wb") as output:
            os.fchmod(output.fileno(), path.stat().st_mode & 0o777)
            output.write(after)
            output.flush()
            os.fsync(output.fileno())
        if (await tools.file_state(path))["sha256"] != before["sha256"]:
            raise ValueError("File changed during edit preparation; no replacement was performed")
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    tools.change(path, before, await tools.file_state(path))
    return "completed", canonical(tools.evidence), None, False
