import argparse
import asyncio
import copy
import hashlib
import json
import os
import re
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path

from acp import PROTOCOL_VERSION, run_agent
from acp.exceptions import RequestError
from acp.schema import (
    AgentCapabilities, AgentMessageChunk, ContentToolCallContent, Implementation,
    InitializeResponse, LoadSessionResponse, NewSessionResponse, PromptResponse,
    SessionConfigOptionSelect, SessionConfigSelectOption, SessionMode, SessionModeState,
    SetSessionConfigOptionResponse, SetSessionModeResponse, TextContentBlock,
    ToolCallProgress, ToolCallStart, Usage, UserMessageChunk,
)

from . import __version__
from .contracts import Contracts, load_config, strict_json
from .privacy import canonical
from .runtime import Runtime


CONTRACT = 'urn:sieve-harness:acp:1#/$defs/'


def private_directory(path):
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
        raise ValueError('ACP state directory must be private to its owner')


def private_json(path, value):
    temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        fd = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, 'w') as stream:
            stream.write(canonical(value) + '\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        temporary.unlink(missing_ok=True)


@dataclass
class Session:
    binding: dict
    runtime: object = None
    task: object = None
    servers: object = None
    bridge: object = None
    replaying: bool = False


class SieveAgent:
    def __init__(self, config_path, runtime_factory=Runtime.open):
        self.contracts = Contracts()
        self.config = strict_json(Path(config_path).expanduser().read_text())
        self.contracts.validate(CONTRACT + 'config', self.config)
        for value in self.config['runtime_profiles'] + self.config['workspace_roots'] + [self.config['state_dir'], self.config['catalog_workspace']]:
            if not Path(value).expanduser().is_absolute():
                raise ValueError('ACP profile, workspace and state paths must be absolute')
        self.runtime_factory = runtime_factory
        self.profiles = {}
        for profile in self.config['runtime_profiles']:
            config, _ = load_config(profile)
            if config['schema_version'] < 2:
                raise ValueError('ACP requires the integrated runtime configuration')
            model = config['provider']['model']
            if model in self.profiles:
                raise ValueError('ACP runtime profiles must have distinct model identities')
            if config['provider'].get('reasoning_effort') not in self.config['reasoning_efforts']:
                raise ValueError('Configured profile effort must be an advertised ACP choice')
            self.profiles[model] = config
        self.digest = hashlib.sha256(canonical(self.profiles).encode()).hexdigest()
        self.roots = [Path(p).expanduser().resolve(strict=True) for p in self.config['workspace_roots']]
        if any(not p.is_dir() for p in self.roots):
            raise ValueError('ACP workspace roots must be existing directories')
        self.state = Path(self.config['state_dir']).expanduser().resolve()
        if any(self.state.is_relative_to(p) for p in self.roots):
            raise ValueError('ACP private state must be outside allowed workspaces')
        private_directory(self.state)
        for name in ('sessions', 'configs', 'journals'):
            private_directory(self.state / name)
        self.catalog_workspace = str(Path(self.config["catalog_workspace"]).expanduser().resolve(strict=True))
        if not Path(self.catalog_workspace).is_dir():
            raise ValueError('ACP catalog workspace must be an existing directory')
        self.sessions = {}
        self.conn = None

    def on_connect(self, conn):
        self.conn = conn

    async def initialize(self, protocol_version, **kwargs):
        return InitializeResponse(protocol_version=PROTOCOL_VERSION,
            agent_info=Implementation(name='sieve-harness', title='Sieve Harness', version=__version__),
            agent_capabilities=AgentCapabilities(load_session=True))

    def workspace(self, cwd, mcp_servers=None, additional_directories=None, catalog=False):
        for server in mcp_servers or []:
            server = server if isinstance(server, dict) else server.model_dump(by_alias=True, exclude_none=True)
            if server.get('type', 'stdio') != 'stdio' or server.get('command') not in self.config['mcp_stdio_commands']:
                raise RequestError.invalid_params({'reason': 'MCP transport or executable is not allowed by this ACP profile'})
        if additional_directories:
            raise RequestError.invalid_params({'reason': 'Additional workspace directories are unsupported'})
        try:
            path = Path(cwd)
            if not path.is_absolute():
                raise ValueError()
            path = path.resolve(strict=True)
            if catalog and str(path) == self.catalog_workspace:
                return str(path)
            if not path.is_dir() or not any(path.is_relative_to(root) for root in self.roots):
                raise ValueError()
            if self.state.is_relative_to(path) or path.is_relative_to(self.state):
                raise ValueError()
            return str(path)
        except (OSError, ValueError):
            raise RequestError.invalid_params({'reason': 'Workspace is outside the configured ACP roots'}) from None

    def get(self, session_id):
        if session_id not in self.sessions:
            raise RequestError.invalid_params({'reason': 'Unknown ACP session; load it first'})
        return self.sessions[session_id]

    def options(self, session):
        return [SessionConfigOptionSelect(id='model', name='Model', category='model', type='select',
            current_value=session.binding['model'], options=[SessionConfigSelectOption(value=m, name=m) for m in self.profiles]),
            SessionConfigOptionSelect(id='reasoning_effort', name='Reasoning effort', category='thought_level', type='select',
            current_value=session.binding['reasoning_effort'], options=[SessionConfigSelectOption(value=e, name=e) for e in self.config['reasoning_efforts']])]

    def modes(self):
        return SessionModeState(current_mode_id='sieve', available_modes=[SessionMode(id='sieve', name='Configured Sieve tools',
            description='Trusted host tools under private runtime configuration; no OS sandbox or approval enforcement.')])

    def save(self, session):
        if session.binding['workspace'] == self.catalog_workspace:
            return
        self.contracts.validate(CONTRACT + 'session', session.binding)
        private_json(self.state / 'sessions' / (session.binding['session_id'] + '.json'), session.binding)

    async def new_session(self, cwd, mcp_servers=None, additional_directories=None, **kwargs):
        workspace = self.workspace(cwd, mcp_servers, additional_directories, catalog=True)
        model = next(iter(self.profiles))
        identity = uuid.uuid4().hex
        session = Session({'schema_version': 1, 'session_id': identity, 'workspace': workspace,
            'profile_digest': self.digest, 'model': model,
            'reasoning_effort': self.profiles[model]['provider']['reasoning_effort']})
        if workspace != self.catalog_workspace:
            self.save(session)
        session.servers = [v if isinstance(v, dict) else v.model_dump(by_alias=True, exclude_none=True) for v in mcp_servers or []]
        self.sessions[identity] = session
        return NewSessionResponse(session_id=identity, modes=self.modes(), config_options=self.options(session))

    async def runtime(self, session):
        self.workspace(session.binding["workspace"])
        if session.runtime is None:
            binding = session.binding
            config = copy.deepcopy(self.profiles[binding['model']])
            config['workspace'] = binding['workspace']
            config['state_dir'] = str(self.state / 'journals')
            config['provider']['reasoning_effort'] = binding['reasoning_effort']
            path = self.state / 'configs' / (binding['session_id'] + '.json')
            private_json(path, config)
            session.runtime = await self.runtime_factory(path, binding['session_id'],
                event_sink=lambda event: self.event(binding['session_id'], event))
            if session.servers:
                secrets = [v["value"] for server in session.servers for v in server.get("env", [])
                    if re.search("TOKEN|KEY|SECRET|PASS|AUTH", v["name"], re.IGNORECASE) and v["value"]]
                session.runtime.redactor.secrets = sorted(set(session.runtime.redactor.secrets + secrets), key=len, reverse=True)
                from .acp_mcp import AcpTools
                bridge = AcpTools(session.runtime.tools, session.runtime.redactor)
                try:
                    await bridge.connect(session.servers, binding["workspace"])
                except BaseException:
                    await session.runtime.close()
                    session.runtime = None
                    raise
                session.bridge = bridge
                session.runtime.tools = bridge
        return session.runtime

    async def load_session(self, cwd, session_id, mcp_servers=None, additional_directories=None, **kwargs):
        workspace = self.workspace(cwd, mcp_servers, additional_directories)
        if not re.fullmatch('[a-f0-9]{32}', session_id):
            raise RequestError.invalid_params({'reason': 'Invalid ACP session identity'})
        if session_id in self.sessions and self.sessions[session_id].task:
            raise RequestError.invalid_params({'reason': 'Session has an active prompt'})
        try:
            binding = strict_json((self.state / 'sessions' / (session_id + '.json')).read_text())
            self.contracts.validate(CONTRACT + 'session', binding)
            if binding['session_id'] != session_id or binding['workspace'] != workspace or binding['profile_digest'] != self.digest:
                raise ValueError()
            if binding['model'] not in self.profiles or binding['reasoning_effort'] not in self.config['reasoning_efforts']:
                raise ValueError()
        except (OSError, ValueError):
            raise RequestError.invalid_params({'reason': 'Retained session binding is unavailable or incompatible'}) from None
        session = self.sessions.get(session_id) or Session(binding)
        session.servers = [v if isinstance(v, dict) else v.model_dump(by_alias=True, exclude_none=True) for v in mcp_servers or []]
        self.sessions[session_id] = session
        session.replaying = True
        try:
            runtime = await self.runtime(session)
        finally:
            session.replaying = False
        for event in runtime.journal.events:
            kind, payload = event['event_type'], event['payload']
            if kind == 'runtime.message.accepted':
                await self.conn.session_update(session_id=session_id,
                    update=UserMessageChunk(session_update="user_message_chunk", content=TextContentBlock(type="text", text=payload['message']['content'])))
            elif kind == 'runtime.model.responded' and payload['purpose'] == 'turn':
                await self.event(session_id, event)
            elif kind in ('runtime.tool.requested', 'runtime.tool.started', 'runtime.tool.finished'):
                await self.event(session_id, event)
        return LoadSessionResponse(modes=self.modes(), config_options=self.options(session))

    async def set_config_option(self, session_id, config_id, value, **kwargs):
        session = self.get(session_id)
        if session.task:
            raise RequestError.invalid_params({'reason': 'Cannot change configuration during a prompt'})
        if config_id == 'model' and value in self.profiles:
            changes = {'model': value}
        elif config_id == 'reasoning_effort' and value in self.config['reasoning_efforts']:
            changes = {'reasoning_effort': value}
        else:
            raise RequestError.invalid_params({'reason': 'Unsupported configuration choice'})
        session.task = asyncio.current_task()
        try:
            if session.runtime:
                if session.bridge:
                    await session.bridge.close()
                    session.bridge = None
                await session.runtime.close()
                session.runtime = None
            previous = session.binding
            session.binding = {**previous, **changes}
            try:
                self.save(session)
            except BaseException:
                session.binding = previous
                raise
            return SetSessionConfigOptionResponse(config_options=self.options(session))
        finally:
            session.task = None

    async def set_session_mode(self, session_id, mode_id, **kwargs):
        self.get(session_id)
        if mode_id != 'sieve':
            raise RequestError.invalid_params({'reason': 'Only configured Sieve tool mode is supported'})
        return SetSessionModeResponse()

    async def event(self, session_id, event):
        if self.sessions[session_id].replaying:
            return
        kind, payload = event['event_type'], event['payload']
        meta = {'sieve': {key: event[key] for key in ('journal_id', 'stream_id', 'event_id', 'coverage')}}
        update = None
        if kind == 'runtime.model.responded' and payload['purpose'] == 'turn' and payload.get('finish_reason') != 'length':
            if payload['message']['content']:
                update = AgentMessageChunk(session_update="agent_message_chunk", content=TextContentBlock(type="text", text=payload['message']['content']), field_meta=meta)
        elif kind == 'runtime.tool.requested':
            try:
                arguments = strict_json(payload['arguments_json'])
            except ValueError:
                arguments = {'arguments_json': payload['arguments_json']}
            update = ToolCallStart(session_update='tool_call', tool_call_id=payload['attempt_id'],
                title=payload['name'], kind={'read_file':'read','write_file':'edit','edit_file':'edit',
                'search_files':'search','run_command':'execute'}.get(payload['name'], 'other'),
                status='pending', raw_input=arguments, field_meta=meta)
        elif kind == 'runtime.tool.started':
            update = ToolCallProgress(session_update='tool_call_update', tool_call_id=payload['attempt_id'], status='in_progress', field_meta=meta)
        elif kind == 'runtime.tool.finished':
            meta['sieve']['outcome'] = payload['status']
            update = ToolCallProgress(session_update='tool_call_update', tool_call_id=payload['attempt_id'],
                status='completed' if payload['status'] == 'completed' else 'failed',
                content=[ContentToolCallContent(type='content', content=TextContentBlock(type="text", text=payload['message']['content']))],
                raw_output=payload['message']['content'], field_meta=meta)
        if update is not None:
            await self.conn.session_update(session_id=session_id, update=update)

    def usage(self, runtime):
        values = [e['payload']['usage'] for e in runtime.journal.events if e['event_type'] == 'runtime.model.responded']
        if not values or any(type(v.get(k)) is not int or v[k] < 0 for v in values for k in ('prompt_tokens','completion_tokens')):
            return None
        inputs = sum(v['prompt_tokens'] for v in values)
        outputs = sum(v['completion_tokens'] for v in values)
        return Usage(total_tokens=inputs + outputs, input_tokens=inputs, output_tokens=outputs)

    async def prompt(self, session_id, prompt, **kwargs):
        session = self.get(session_id)
        if session.task:
            raise RequestError.invalid_params({'reason': 'A prompt is already active for this session'})
        if not prompt or any(not isinstance(block, TextContentBlock) for block in prompt):
            raise RequestError.invalid_params({'reason': 'Only nonempty text prompt blocks are supported'})
        session.task = asyncio.current_task()
        try:
            runtime = await self.runtime(session)
            await runtime.run_turn('\n'.join(block.text for block in prompt))
            return PromptResponse(stop_reason='end_turn', usage=self.usage(runtime))
        except asyncio.CancelledError:
            return PromptResponse(stop_reason='cancelled')
        except RequestError:
            raise
        except Exception:
            raise RequestError.internal_error({'reason': 'Sieve turn failed; inspect the retained private runtime journal'}) from None
        finally:
            session.task = None

    async def cancel(self, session_id, **kwargs):
        session = self.get(session_id)
        if session.task:
            session.task.cancel()

    async def shutdown(self):
        tasks = [s.task for s in self.sessions.values() if s.task and s.task is not asyncio.current_task()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for session in self.sessions.values():
            if session.bridge:
                await session.bridge.close()
                session.bridge = None
            if session.runtime:
                await session.runtime.close()


async def serve(config_path):
    agent = SieveAgent(config_path)
    try:
        await run_agent(agent, stdio_buffer_limit_bytes=agent.config["stdio_buffer_limit_bytes"])
    finally:
        await agent.shutdown()


def main():
    parser = argparse.ArgumentParser(description='Sieve Harness ACP stdio provider')
    parser.add_argument('--config', required=True, help='Private versioned ACP profile')
    args = parser.parse_args()
    try:
        asyncio.run(serve(args.config))
    except KeyboardInterrupt:
        return 130
    except Exception:
        print('Sieve ACP failed; check the private profile and retained journal.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
