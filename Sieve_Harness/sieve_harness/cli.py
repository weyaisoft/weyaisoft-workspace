import argparse
import asyncio
import sys

from .runtime import Runtime


async def terminal_input():
    loop = asyncio.get_running_loop()
    future = loop.create_future()
    print("You> ", end="", flush=True)

    def ready():
        if not future.done():
            future.set_result(sys.stdin.readline())

    try:
        loop.add_reader(sys.stdin.fileno(), ready)
    except PermissionError:
        return sys.stdin.readline()
    try:
        return await future
    finally:
        loop.remove_reader(sys.stdin.fileno())


async def run(args):
    runtime = await Runtime.open(args.config, args.session)
    print("Session: " + runtime.session_id, file=sys.stderr)
    try:
        if args.prompt is not None:
            print(await runtime.run_turn(args.prompt))
        else:
            while True:
                try:
                    prompt = await terminal_input()
                except EOFError:
                    break
                if prompt == "":
                    break
                if prompt.strip() == "/exit":
                    break
                if prompt.strip():
                    try:
                        print("Harness> " + await runtime.run_turn(prompt))
                    except Exception as error:
                        print(runtime.redactor.text(str(error)), file=sys.stderr)
    finally:
        await runtime.close()


def main():
    parser = argparse.ArgumentParser(description="Small local coding harness")
    parser.add_argument("--config", required=True, help="Private runtime JSON configuration")
    parser.add_argument("--session", help="Resume an existing private session")
    parser.add_argument("--prompt", help="Run one turn and exit; omit for the terminal conversation")
    args = parser.parse_args()
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        print("Cancelled; retained history is available for resume", file=sys.stderr)
        return 130
    except Exception as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0
