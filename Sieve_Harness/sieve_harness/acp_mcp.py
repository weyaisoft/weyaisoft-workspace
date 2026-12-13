import asyncio
import hashlib
import re

from .contracts import strict_json
from .privacy import canonical


class StdioBridge:
    def __init__(self, server, cwd):
        self.server, self.cwd = server, cwd
        self.queue = asyncio.Queue()
        self.ready = asyncio.get_running_loop().create_future()
        self.task = asyncio.create_task(self.serve())

    async def serve(self):
        from mcp import ClientSession, types
        from mcp.client.stdio import StdioServerParameters, stdio_client
        params = StdioServerParameters(command=self.server['command'], args=self.server['args'], cwd=self.cwd,
            env={v['name']: v['value'] for v in self.server.get('env', [])})
        try:
            async with stdio_client(params) as streams:
                async with ClientSession(*streams) as client:
                    await client.initialize()
                    tools, cursor, seen = [], None, set()
                    while True:
                        result = await client.list_tools(params=types.PaginatedRequestParams(cursor=cursor) if cursor else None)
                        tools.extend(result.tools)
                        cursor = result.next_cursor
                        if cursor is None:
                            break
                        if cursor in seen:
                            raise ValueError('MCP tool pagination did not advance')
                        seen.add(cursor)
                    self.ready.set_result(tools)
                    while request := await self.queue.get():
                        name, arguments, future = request
                        if future.cancelled():
                            continue
                        call = asyncio.create_task(client.call_tool(name, arguments))
                        future.add_done_callback(lambda f, operation=call: operation.cancel() if f.cancelled() else None)
                        try:
                            result = await call
                            if not future.done():
                                future.set_result(result)
                        except asyncio.CancelledError:
                            if not future.done():
                                future.cancel()
                            if asyncio.current_task().cancelling():
                                raise
                        except Exception as error:
                            if not future.done():
                                future.set_exception(error)
        except BaseException as error:
            if not self.ready.done():
                self.ready.set_exception(ValueError('MCP stdio initialization failed'))
            while not self.queue.empty():
                request = self.queue.get_nowait()
                if request and not request[2].done():
                    request[2].set_exception(ValueError('MCP stdio connection ended'))
            if isinstance(error, asyncio.CancelledError):
                raise

    async def invoke(self, name, arguments):
        if self.task.done():
            raise ValueError('MCP stdio connection is unavailable')
        future = asyncio.get_running_loop().create_future()
        self.queue.put_nowait((name, arguments, future))
        return await future

    async def close(self):
        self.queue.put_nowait(None)
        await self.task


class AcpTools:
    def __init__(self, tools, redactor):
        self.tools, self.redactor = tools, redactor
        self.bridges, self.remote, self.extra = [], {}, []

    @property
    def evidence(self):
        return self.tools.evidence

    @evidence.setter
    def evidence(self, value):
        self.tools.evidence = value

    async def connect(self, servers, cwd):
        try:
            for server in servers:
                bridge = StdioBridge(server, cwd)
                self.bridges.append(bridge)
                for tool in await bridge.ready:
                    name = 'mcp__' + re.sub('[^A-Za-z0-9_]', '_', server['name']) + '__' + re.sub('[^A-Za-z0-9_]', '_', tool.name)
                    if name in self.remote:
                        raise ValueError('MCP tool wire-name collision')
                    definition = {'type':'function','function':{'name':name,
                        'description':self.redactor.text(tool.description or tool.name), 'parameters':tool.input_schema}}
                    revision = hashlib.sha256(canonical(definition).encode()).hexdigest()
                    self.remote[name] = (bridge, tool.name, revision)
                    self.extra.append(self.redactor.value(definition))
        except BaseException:
            await self.close()
            raise

    def definitions(self):
        return self.tools.definitions() + self.extra

    async def execute(self, name, arguments, started):
        if name not in self.remote:
            return await self.tools.execute(name, arguments, started)
        bridge, remote_name, revision = self.remote[name]
        arguments = strict_json(arguments)
        if not isinstance(arguments, dict):
            raise ValueError('MCP tool arguments must be an object')
        self.evidence = {'tool':name,'manifest_revision':revision}
        await started()
        result = await bridge.invoke(remote_name, arguments)
        text = self.redactor.text(canonical(result.model_dump(by_alias=True, exclude_none=True)))
        artifact = self.tools.artifacts.put(text)
        self.evidence['artifact'] = artifact
        page = self.tools.artifacts.read(artifact['id'], 0, self.tools.config['inline_output_bytes'])
        truncated = artifact['coverage'] == 'truncated' or page['next_offset'] is not None
        output = page['text']
        if truncated:
            output += '\nRetained MCP output artifact: ' + artifact['id']
        return 'failed' if result.is_error else 'completed', output, None, truncated

    async def close(self):
        await asyncio.gather(*(bridge.close() for bridge in self.bridges))
        self.bridges = []
