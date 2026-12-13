import asyncio
import copy
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

try:
    from acp.exceptions import RequestError
    from acp.schema import ImageContentBlock, TextContentBlock
except ImportError:
    ACP_AVAILABLE = False
else:
    ACP_AVAILABLE = True
    from sieve_harness.acp import SieveAgent
from sieve_harness.runtime import Runtime
from tests.test_runtime import ScriptedProvider, answer, call


ROOT = Path(__file__).resolve().parents[1]


class Receiver:
    def __init__(self):
        self.updates = []

    async def session_update(self, session_id, update):
        self.updates.append((session_id, update.model_dump(by_alias=True, exclude_none=True)))


@unittest.skipUnless(ACP_AVAILABLE, "Install the optional acp dependencies to run ACP checks")
class AcpTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / 'workspace'
        self.work.mkdir()
        self.profile = self.root / 'runtime.json'
        self.config = json.loads((ROOT / 'templates/runtime-v3.example.json').read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / 'original-state'))
        self.config['provider']['reasoning_effort'] = 'high'
        self.config['context']['auto_compact'] = False
        self.config['continuity']['instructions']['enabled'] = False
        self.profile.write_text(json.dumps(self.config))
        self.acp_config = self.root / 'acp.json'
        self.acp_config.write_text(json.dumps({'schema_version':1,'stdio_buffer_limit_bytes':52428800,'mcp_stdio_commands':[],'runtime_profiles':[str(self.profile)],
            'workspace_roots':[str(self.work)],'catalog_workspace':str(self.root),'state_dir':str(self.root/'private'),'reasoning_efforts':['low','high']}))
        self.receiver = Receiver()

    async def agent(self, responses):
        provider = ScriptedProvider(responses)
        async def factory(*args, **kwargs):
            return await Runtime.open(*args, provider_factory=lambda _: provider, **kwargs)
        agent = SieveAgent(self.acp_config, factory)
        agent.on_connect(self.receiver)
        self.addAsyncCleanup(agent.shutdown)
        session = await agent.new_session(str(self.work))
        return agent, session.session_id, provider

    async def test_runtime_tools_deliver_events_and_retained_source_identity(self):
        agent, identity, provider = await self.agent([call('write_file',{'path':'result.txt','content':'verified'}), answer('done')])
        await agent.set_config_option(identity, 'reasoning_effort', 'low')
        result = await agent.prompt(identity,[TextContentBlock(type="text", text='Create the result')])
        self.assertEqual(result.stop_reason,'end_turn')
        self.assertEqual((self.work/'result.txt').read_text(),'verified')
        self.assertTrue(all(body['reasoning_effort']=='low' for body in provider.requests))
        updates = [u for _,u in self.receiver.updates]
        self.assertEqual([u['status'] for u in updates if u['sessionUpdate'].startswith('tool_call')],['pending','in_progress','completed'])
        self.assertEqual(updates[-1]['content']['text'],'done')
        self.assertEqual(next(u['rawInput'] for u in updates if u['sessionUpdate']=='tool_call'),{'path':'result.txt','content':'verified'})
        runtime=agent.get(identity).runtime
        for update in updates:
            ref=update['_meta']['sieve']
            self.assertIn(ref['event_id'],runtime.journal.by_id)
        self.assertIsNone(result.usage)
        self.assertEqual(os.stat(agent.state/'sessions'/f'{identity}.json').st_mode&0o777,0o600)

    async def test_restart_replays_without_model_calls_or_reexecuting_tools(self):
        agent, identity, _ = await self.agent([call('write_file',{'path':'kept.txt','content':'original'}),answer('remembered')])
        await agent.prompt(identity,[TextContentBlock(type="text", text='Remember the value cobalt')])
        await agent.shutdown()
        (self.work/'kept.txt').write_text('external correction')
        other, _, provider = await self.agent([answer('continued')])
        await other.load_session(str(self.work),identity)
        self.assertEqual(provider.requests,[])
        self.assertEqual((self.work/'kept.txt').read_text(),'external correction')
        await other.prompt(identity,[TextContentBlock(type="text", text='Continue')])
        messages=provider.requests[0]['messages']
        self.assertEqual(sum(m.get('content')=='Remember the value cobalt' for m in messages),1)
        self.assertIn('remembered',[m.get('content') for m in messages])
        with self.assertRaises(RequestError):
            await other.load_session(str(self.root),identity)

    async def test_cancel_is_terminal_and_next_prompt_retains_original_input(self):
        started=asyncio.Event()
        async def blocked(body):
            started.set()
            await asyncio.Event().wait()
        agent,identity,provider=await self.agent([blocked,answer('continued')])
        task=asyncio.create_task(agent.prompt(identity,[TextContentBlock(type="text", text='Keep this input')]))
        await started.wait()
        with self.assertRaises(RequestError):
            await agent.prompt(identity,[TextContentBlock(type="text", text='overlap')])
        with self.assertRaises(RequestError):
            await agent.set_config_option(identity,'reasoning_effort','low')
        await agent.cancel(identity)
        self.assertEqual((await task).stop_reason,'cancelled')
        self.assertTrue(any(e['event_type']=='runtime.turn.cancelled' for e in agent.get(identity).runtime.journal.events))
        await agent.prompt(identity,[TextContentBlock(type="text", text='Proceed')])
        self.assertIn('Keep this input',[m.get('content') for m in provider.requests[-1]['messages']])

    async def test_capabilities_and_unsupported_inputs_are_honest(self):
        agent,identity,_=await self.agent([])
        self.assertEqual((await agent.initialize(2)).protocol_version,1)
        self.assertTrue((await agent.initialize(1)).agent_capabilities.load_session)
        for kwargs in ({'mcp_servers':[{'name':'unexpected'}]},{'additional_directories':[str(self.root)]}):
            with self.assertRaises(RequestError): await agent.new_session(str(self.work),**kwargs)
        for key,value in [('model','missing'),('reasoning_effort','extreme'),('unknown','high')]:
            with self.assertRaises(RequestError): await agent.set_config_option(identity,key,value)
        with self.assertRaises(RequestError): await agent.set_session_mode(identity,'sandbox')
        with self.assertRaises(RequestError): await agent.prompt(identity,[ImageContentBlock(type='image',data='',mime_type='image/png')])
        for cwd in ('relative',str(self.root.parent)):
            with self.assertRaises(RequestError): await agent.new_session(cwd)
        with self.assertRaises(RequestError): await agent.load_session(str(self.work),'../escape')
        catalog=await agent.new_session(str(self.root))
        self.assertTrue(catalog.config_options)
        await agent.set_config_option(catalog.session_id,'reasoning_effort','low')
        self.assertFalse((agent.state/'sessions'/f'{catalog.session_id}.json').exists())
        with self.assertRaises(RequestError): await agent.prompt(catalog.session_id,[TextContentBlock(type='text',text='Run outside allowed roots')])
        data=json.loads(self.acp_config.read_text())
        bad=copy.deepcopy(data);bad['catalog_workspace']=str(self.profile)
        self.acp_config.write_text(json.dumps(bad))
        with self.assertRaises(ValueError): SieveAgent(self.acp_config)
        bad=copy.deepcopy(data);bad['state_dir']='relative'
        self.acp_config.write_text(json.dumps(bad))
        with self.assertRaises(ValueError): SieveAgent(self.acp_config)
        bad=copy.deepcopy(data);bad['stdio_buffer_limit_bytes']=0
        self.acp_config.write_text(json.dumps(bad))
        with self.assertRaises(ValueError): SieveAgent(self.acp_config)
        data['unexpected']=True
        self.acp_config.write_text(json.dumps(data))
        with self.assertRaises(ValueError): SieveAgent(self.acp_config)

    async def test_allowed_stdio_mcp_runs_through_runtime_and_redacts_credentials(self):
        script=self.root/'mcp_fixture.py'
        script.write_text("import os\nfrom mcp.server.mcpserver import MCPServer\ns=MCPServer('fixture')\n@s.tool()\ndef echo(value: str) -> str:\n    return value + os.environ['TEST_AUTHORIZATION']\ns.run(transport='stdio')\n")
        config=json.loads(self.acp_config.read_text());config['mcp_stdio_commands']=[sys.executable]
        self.acp_config.write_text(json.dumps(config))
        agent,_,provider=await self.agent([call('mcp__fixture__echo',{'value':'hello'}),answer('remote done')])
        session=await agent.new_session(str(self.work),mcp_servers=[{'name':'fixture','command':sys.executable,'args':['-B',str(script)],'env':[{'name':'TEST_AUTHORIZATION','value':'fixture-secret'}]}])
        response=await agent.prompt(session.session_id,[TextContentBlock(type='text',text='Use the remote tool')])
        self.assertEqual(response.stop_reason,'end_turn')
        runtime=agent.get(session.session_id).runtime
        self.assertIn('mcp__fixture__echo',[d['function']['name'] for d in provider.requests[0]['tools']])
        results=[e for e in runtime.journal.events if e['event_type']=='runtime.tool.finished']
        self.assertEqual(results[0]['payload']['status'],'completed')
        self.assertIn('hello[REDACTED]',results[0]['payload']['message']['content'])
        self.assertNotIn('fixture-secret',json.dumps(runtime.journal.events))
        await agent.shutdown()
        self.assertEqual(agent.get(session.session_id).bridge,None)

    async def test_mcp_cancellation_preserves_partial_effects_and_closes_owned_process(self):
        script=self.root/'mcp_cancel.py'
        marker=self.root/'effect.json'
        script.write_text("import asyncio,json,os\nfrom pathlib import Path\nfrom mcp.server.mcpserver import MCPServer\ns=MCPServer('fixture')\n@s.tool()\nasync def block() -> str:\n Path("+repr(str(marker))+").write_text(json.dumps({'pid':os.getpid()}))\n await asyncio.Event().wait()\n return 'unreachable'\n@s.tool()\ndef echo(value: str) -> str:\n return value\ns.run(transport='stdio')\n")
        config=json.loads(self.acp_config.read_text());config['mcp_stdio_commands']=[sys.executable]
        self.acp_config.write_text(json.dumps(config))
        agent,_,provider=await self.agent([call('mcp__fixture__block',{}),call('mcp__fixture__echo',{'value':'continued'},'second-call'),answer('done')])
        session=await agent.new_session(str(self.work),mcp_servers=[{'name':'fixture','command':sys.executable,'args':['-B',str(script)],'env':[]}])
        task=asyncio.create_task(agent.prompt(session.session_id,[TextContentBlock(type='text',text='Call the blocked tool')]))
        async def wait_effect():
            while not marker.exists(): await asyncio.sleep(0.01)
        await asyncio.wait_for(wait_effect(),10)
        pid=json.loads(marker.read_text())['pid']
        await agent.cancel(session.session_id)
        self.assertEqual((await task).stop_reason,'cancelled')
        result=[e for e in agent.get(session.session_id).runtime.journal.events if e['event_type']=='runtime.tool.finished'][-1]
        self.assertEqual(result['payload']['status'],'cancelled')
        self.assertEqual(result['payload']['coverage'],'partial')
        self.assertTrue(marker.exists())
        self.assertEqual((await agent.prompt(session.session_id,[TextContentBlock(type='text',text='Continue safely')])).stop_reason,'end_turn')
        await agent.shutdown()
        with self.assertRaises(ProcessLookupError): os.kill(pid,0)

    async def test_model_choice_changes_dispatch_and_invalid_binding_is_rejected(self):
        second=self.root/'second-runtime.json'
        config=copy.deepcopy(self.config);config['provider']['model']='fixture-alternative'
        second.write_text(json.dumps(config))
        profile=json.loads(self.acp_config.read_text());profile['runtime_profiles'].append(str(second))
        self.acp_config.write_text(json.dumps(profile))
        agent,identity,provider=await self.agent([answer('first'),answer('second')])
        await agent.prompt(identity,[TextContentBlock(type='text',text='Original turn')])
        original_close=agent.get(identity).runtime.close
        closing,release=asyncio.Event(),asyncio.Event()
        async def delayed_close():
            closing.set()
            await release.wait()
            await original_close()
        agent.get(identity).runtime.close=delayed_close
        change=asyncio.create_task(agent.set_config_option(identity,'model','fixture-alternative'))
        await closing.wait()
        with self.assertRaises(RequestError): await agent.prompt(identity,[TextContentBlock(type='text',text='unsafe overlap')])
        release.set()
        await change
        await agent.prompt(identity,[TextContentBlock(type='text',text='New model')])
        self.assertEqual(provider.requests[-1]['model'],'fixture-alternative')
        self.assertEqual(sum(m.get('content')=='Original turn' for m in provider.requests[-1]['messages']),1)
        await agent.shutdown()
        binding=agent.state/'sessions'/f'{identity}.json'
        bad=json.loads(binding.read_text());bad['workspace']=str(self.root)
        binding.write_text(json.dumps(bad))
        other,_,_=await self.agent([])
        with self.assertRaises(RequestError): await other.load_session(str(self.work),identity)

    async def test_unknown_tool_outcome_is_recovered_without_reexecution(self):
        agent,identity,provider=await self.agent([call('write_file',{'path':'uncertain.txt','content':'wrong'})])
        runtime=await agent.runtime(agent.get(identity))
        await runtime.accept_input('Prior interrupted turn')
        await runtime.next_response()
        await runtime.close()
        agent.get(identity).runtime=None
        (self.work/'uncertain.txt').write_text('inspect this effect')
        other,_,new_provider=await self.agent([answer('inspected')])
        await other.load_session(str(self.work),identity)
        self.assertEqual((self.work/'uncertain.txt').read_text(),'inspect this effect')
        events=other.get(identity).runtime.journal.events
        recovered=[e for e in events if e['event_type']=='runtime.tool.finished']
        self.assertEqual(recovered[-1]['payload']['status'],'unknown')
        replayed=[u for sid,u in self.receiver.updates if sid==identity and u.get('_meta',{}).get('sieve',{}).get('event_id')==recovered[-1]['event_id']]
        self.assertEqual(len(replayed),1)
        await other.prompt(identity,[TextContentBlock(type='text',text='Inspect before acting')])
        self.assertTrue(any('UNKNOWN:' in (m.get('content') or '') for m in new_provider.requests[0]['messages']))

    async def test_terminal_import_does_not_resolve_optional_acp_or_mcp(self):
        code="import sys; sys.modules['acp']=None; sys.modules['mcp']=None; import sieve_harness.cli; assert 'sieve_harness.acp' not in sys.modules; assert 'sieve_harness.acp_mcp' not in sys.modules"
        process=await asyncio.create_subprocess_exec(sys.executable,'-B','-c',code,cwd=str(ROOT))
        self.assertEqual(await process.wait(),0)
        code="import asyncio,sys; sys.modules['mcp']=None; from sieve_harness.acp import SieveAgent; a=SieveAgent(sys.argv[1]); asyncio.run(a.new_session(sys.argv[2])); assert 'sieve_harness.acp_mcp' not in sys.modules"
        process=await asyncio.create_subprocess_exec(sys.executable,'-B','-c',code,str(self.acp_config),str(self.work),cwd=str(ROOT))
        self.assertEqual(await process.wait(),0)

    async def test_real_stdio_negotiation_unknown_method_and_clean_eof(self):
        self.config['provider']['model']='transport-fixture-' + 'x' * 70000
        self.profile.write_text(json.dumps(self.config))
        process=await asyncio.create_subprocess_exec(sys.executable,'-B',str(ROOT/'scripts/run_acp.py'),'--config',str(self.acp_config),
            stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE,cwd=str(self.work),limit=52428800)
        try:
            async def request(identity,method,params):
                process.stdin.write((json.dumps({'jsonrpc':'2.0','id':identity,'method':method,'params':params})+'\n').encode())
                await process.stdin.drain()
                return json.loads(await asyncio.wait_for(process.stdout.readline(),10))
            init=await request(1,'initialize',{'protocolVersion':2,'clientCapabilities':{}})
            self.assertEqual(init['result']['protocolVersion'],1)
            new=await request(2,'session/new',{'cwd':str(self.work),'mcpServers':[]})
            self.assertIn('sessionId',new['result'])
            self.assertEqual(new['result']['configOptions'][0]['currentValue'],self.config['provider']['model'])
            bad=await request(3,'unknown/method',{})
            self.assertEqual(bad['error']['code'],-32601)
            process.stdin.close()
            self.assertEqual(await asyncio.wait_for(process.wait(),10),0,(await process.stderr.read()).decode())
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()
