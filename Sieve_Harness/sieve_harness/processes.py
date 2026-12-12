import asyncio
import os
import signal
from contextlib import suppress


async def terminate(process, grace):
    with suppress(ProcessLookupError):
        os.killpg(process.pid, signal.SIGTERM)
    try:
        await asyncio.wait_for(process.wait(), grace)
    except TimeoutError:
        pass
    with suppress(ProcessLookupError):
        os.killpg(process.pid, signal.SIGKILL)
    await process.wait()


async def capture(process, redactor, limit, timeout, grace, input_data=None):
    output = bytearray()
    truncated = False
    filter_stream = redactor.stream()

    async def drain():
        nonlocal truncated
        while chunk := await process.stdout.read(4096):
            safe = filter_stream.feed(chunk)
            space = max(0, limit - len(output))
            output.extend(safe[:space])
            truncated |= len(safe) > space
        safe = filter_stream.feed(b"", final=True)
        space = max(0, limit - len(output))
        output.extend(safe[:space])
        truncated |= len(safe) > space

    reader = asyncio.create_task(drain())
    status = "completed"
    try:
        async with asyncio.timeout(timeout):
            if input_data is not None:
                process.stdin.write(input_data)
                await process.stdin.drain()
                process.stdin.close()
            await process.wait()
            await reader
        if process.returncode:
            status = "failed"
    except TimeoutError:
        status = "timed_out"
        await terminate(process, grace)
        with suppress(asyncio.CancelledError):
            await reader
    except asyncio.CancelledError:
        await terminate(process, grace)
        with suppress(asyncio.CancelledError):
            await reader
        raise
    except OSError:
        await terminate(process, grace)
        raise
    finally:
        if not reader.done():
            reader.cancel()
            with suppress(asyncio.CancelledError):
                await reader
    return status, output.decode("utf-8", errors="replace"), process.returncode, truncated
