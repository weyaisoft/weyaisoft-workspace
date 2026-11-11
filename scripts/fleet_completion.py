"""Require an evidence-linked review before a normal agent turn can finish."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile


MARKER = 'Fleet completion gate:'
PROMISE = re.compile(r"(?:^|(?<=[.!?])\s+|\n)\s*(?:[-*]\s+)?(?:Next[, :]\s*)?I(?:['’]ll| will| am going to|['’]m going to)\s+[^\n.!?]+[.!?]?", re.I)
CANCEL = re.compile(r"(?:please\s+)?(?:stop|pause|cancel|abort)(?:\s+(?:working|this task|the task|this work|the work|now))?[.!]?", re.I)


def text(value):
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return '\n'.join(filter(None, (text(item) for item in value)))
    if isinstance(value, dict):
        for key in ('text', 'content', 'output', 'message'):
            if key in value:
                return text(value[key])
    return ''


def ordinary_user(message):
    stripped = message.strip()
    return bool(stripped) and not stripped.startswith((
        '# AGENTS.md', '<environment_context>', '<external_codex_apps_open_page>',
        '<hook_prompt', '<subagent_notification>', MARKER))


def call_text(value):
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


REVIEW_OPTION = re.compile(r'--review(?=[\s="\'\\]|$)')
RECORDED = re.compile(r'\{"status": "completion_review_recorded"[^\n]*\}')


def own_calls(calls):
    """The running --review call, whose own output the review cannot cover: the last call still waiting."""
    pending = [call for call, state in calls.items() if call and not state['answered']]
    named = [call for call in pending if REVIEW_OPTION.search(calls[call]['text'])]
    if len(named) != 1 or pending[-1] != named[0]:
        raise ValueError('The running --review call must be the only and last waiting tool call; '
                         'run --review as a tool call of its own, the last one of the turn')
    return named


HOST_LINE = re.compile(r'Chunk ID: \S+|Wall time:? [\d.]+ seconds|Process exited with code 0|Script completed|'
                       r'Original token count: \d+|Output:|\[This command.*')


def chained_after_review(entries, own):
    """A result of the review call that holds anything besides the review confirmation and host lines."""
    for entry in entries:
        if entry['kind'] == 'result' and entry.get('call') in own:
            rest = RECORDED.sub('', entry['text'])
            if not RECORDED.search(entry['text']) or any(
                    line.strip() and not HOST_LINE.fullmatch(line.strip()) for line in rest.splitlines()):
                return entry['id']
    return None


def transcript(path, calls=None):
    entries = []
    calls = {} if calls is None else calls
    with Path(path).open(encoding='utf-8') as stream:
        for line_number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                if not line.endswith('\n'):
                    break
                raise ValueError('Malformed transcript at line ' + str(line_number)) from None
            if not isinstance(record, dict):
                raise ValueError('Transcript record must be an object')
            if record.get('type') == 'response_item':
                payload = record.get('payload', {})
            elif record.get('type') in ('user', 'assistant'):
                payload = record.get('message', {})
            elif record.get('type') == 'attachment':
                queued = record.get('attachment', {})
                if (isinstance(queued, dict) and queued.get('type') == 'queued_command' and
                        isinstance(queued.get('origin'), dict) and queued['origin'].get('kind') == 'human'):
                    message = text(queued.get('prompt', ''))
                    if ordinary_user(message):
                        entries.append({'id': 'L' + str(line_number), 'kind': 'user', 'text': message, 'queued': True})
                continue
            else:
                continue
            if not isinstance(payload, dict):
                continue
            kind = payload.get('type')
            role = payload.get('role', record.get('type'))
            blocks = payload.get('content', [])
            if kind in ('function_call', 'custom_tool_call'):
                calls[payload.get('call_id')] = {'text': call_text(payload.get('arguments', payload.get('input', ''))),
                                                 'answered': False}
                continue
            if kind in ('function_call_output', 'custom_tool_call_output'):
                call = payload.get('call_id')
                if call in calls:
                    calls[call]['answered'] = True
                output = text(payload.get('output', ''))
                entries.append({'id': 'L' + str(line_number), 'kind': 'result', 'text': output, 'call': call,
                                'error': bool(re.search(r'(?:Process exited with code|exitCode["\s:]*)\s*[1-9]', output))})
                continue
            if isinstance(blocks, str):
                blocks = [{'type': 'text', 'text': blocks}]
            if not isinstance(blocks, list):
                continue
            prose = []
            for block_number, block in enumerate(blocks):
                if not isinstance(block, dict):
                    continue
                if block.get('type') == 'tool_use':
                    calls[block.get('id')] = {'text': call_text(block.get('input', {})), 'answered': False}
                elif block.get('type') == 'tool_result':
                    call = block.get('tool_use_id')
                    if call in calls:
                        calls[call]['answered'] = True
                    entries.append({'id': f'L{line_number}:{block_number}', 'kind': 'result', 'call': call,
                                    'text': text(block.get('content', '')), 'error': bool(block.get('is_error'))})
                elif block.get('type') in ('text', 'input_text', 'output_text'):
                    prose.append(text(block))
            message = '\n'.join(prose)
            metadata = payload.get('internal_chat_message_metadata_passthrough', {})
            provenance = metadata.get('content_item_metadata', []) if isinstance(metadata, dict) else []
            hooked = any(isinstance(item, dict) and isinstance(item.get('provenance'), dict) and
                         item['provenance'].get('hook') for item in provenance)
            injected = record.get('isMeta') and record.get('turnOrigin') != 'scheduled'
            if role in ('user', 'assistant') and message and not hooked and not injected:
                if role != 'user' or ordinary_user(message):
                    entries.append({'id': 'L' + str(line_number), 'kind': role, 'text': message})
                    if role == 'user':
                        calls.clear()  # a call left waiting by an earlier turn never holds back this one
    return entries


def obligations(entries, carried=()):
    users = [entry for entry in entries if entry['kind'] == 'user']
    if not users:
        raise ValueError('No genuine user request found in the transcript')
    turns = [entry for entry in users if not entry.get('queued')]
    request = turns[-1] if turns else users[0]
    start = entries.index(request)
    known = {entry['id'] for entry in entries}
    if any(item['source'] not in known for item in carried):
        raise ValueError('Pending source disappeared from the transcript; recover its original evidence before completion')
    required = [item for item in carried if item['source'] != request['id']]
    required.append({'source': request['id'], 'quote': request['text'], 'kind': 'request'})
    for entry in entries[start + 1:]:
        queued = {'source': entry['id'], 'quote': entry['text'], 'kind': 'request'}
        if entry['kind'] == 'user' and queued not in required:
            required.append(queued)
        if entry['kind'] != 'assistant':
            continue
        prose = re.sub(r'\x60{3}.*?\x60{3}', '', entry['text'], flags=re.S)
        prose = '\n'.join(line for line in prose.splitlines() if not line.lstrip().startswith('>'))
        for match in PROMISE.finditer(prose):
            item = {'source': entry['id'], 'quote': match.group().strip(), 'kind': 'promise'}
            if item not in required:
                required.append(item)
    return request, required


def fingerprint(entries, own=()):
    evidence = [entry for entry in entries if entry['kind'] == 'user' or
                (entry['kind'] == 'result' and entry.get('call') not in own)]
    return hashlib.sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()


def record(state, review, entries, calls):
    """Record a validated review; only the running --review call's own output is outside its fingerprint."""
    review = validate_review(review, entries, carried=state.get('required', []))
    own = own_calls(calls)
    state.update({'review': review, 'fingerprint': fingerprint(entries, own), 'own_calls': own,
                  'reviewed': [entry['id'] for entry in entries if entry['kind'] == 'result']})
    return state


def normalized(message):
    return ' '.join(message.split())


def lf(message):
    return message.replace('\r\n', '\n').replace('\r', '\n')


def validate_review(review, entries, final=None, carried=()):
    if not isinstance(review, dict):
        raise ValueError('Review must be an object')
    request, required = obligations(entries, carried)
    if review.get('request') != request['id']:
        raise ValueError('Review does not cover the latest user request')
    draft = review.get('final')
    if not isinstance(draft, str) or not draft.strip():
        raise ValueError('Review needs the exact planned final response')
    if final is not None and normalized(final) != normalized(draft):
        raise ValueError('Closing response changed after its completion review')
    if PROMISE.search(draft):
        raise ValueError('Closing response still promises a future action; do it or explain a real blocker')
    items = review.get('items')
    if not isinstance(items, list) or not items:
        raise ValueError('Review needs request and commitment dispositions')
    conversational = review.get('substantive', True) is False
    if conversational and (any(not isinstance(item, dict) or item.get('status') != 'answered' for item in items) or
                           any(item['kind'] == 'promise' for item in required)):
        raise ValueError('Only a small direct answer without action commitments may omit a recommendation')
    recommendation = review.get('recommendation', {})
    if not isinstance(recommendation, dict):
        raise ValueError('Recommendation must contain an action and reason')
    for key in (() if conversational else ('action', 'reason')):
        value = recommendation.get(key)
        if not isinstance(value, str) or not value.strip() or normalized(value) not in normalized(draft):
            raise ValueError('Closing response must include the recommendation ' + key)
    indexed = {entry['id']: (index, entry) for index, entry in enumerate(entries)}
    for item in items:
        if not isinstance(item, dict) or item.get('source') not in indexed:
            raise ValueError('Review item needs an actual transcript source')
        source_index, source = indexed[item['source']]
        quote = item.get('quote')
        if not isinstance(quote, str) or not quote.strip() or lf(quote) not in lf(source['text']):
            raise ValueError('Review item quotation does not match its source')
        status = item.get('status')
        if status not in ('done', 'answered', 'blocked', 'needs_user', 'cancelled', 'superseded'):
            raise ValueError('Unfinished authorized work remains: ' + str(status))
        summary = item.get('summary')
        if not isinstance(summary, str) or not summary.strip():
            raise ValueError('Each disposition needs a concrete summary')
        evidence = item.get('evidence', [])
        if not isinstance(evidence, list):
            raise ValueError('Evidence must be a list')
        if status == 'answered':
            if source['kind'] != 'user' or evidence or normalized(summary) not in normalized(draft):
                raise ValueError('Only a direct user answer may use answered, with its answer in the final response')
            continue
        if not evidence:
            raise ValueError('Action dispositions need execution evidence or a user decision')
        for reference in evidence:
            if not isinstance(reference, dict) or reference.get('source') not in indexed:
                raise ValueError('Evidence source is not in the transcript')
            evidence_index, observed = indexed[reference['source']]
            snippet = reference.get('quote')
            if not isinstance(snippet, str) or not snippet.strip() or lf(snippet) not in lf(observed['text']):
                raise ValueError('Evidence quotation does not match actual output')
            if evidence_index <= source_index:
                raise ValueError('Evidence predates the promised or requested action')
            if status in ('done', 'blocked') and observed['kind'] != 'result':
                raise ValueError('Action evidence must be a tool result, not an agent assertion')
            if status == 'done' and observed.get('error'):
                raise ValueError('A failed command is not successful completion evidence')
            if status in ('needs_user', 'cancelled', 'superseded') and observed['kind'] not in ('user', 'result'):
                raise ValueError('Handoff evidence must be a user instruction or tool result')
            if status == 'superseded' and observed['kind'] != 'user':
                raise ValueError('Only a real user instruction may replace earlier scope')
            if status == 'cancelled' and (observed['kind'] != 'user' or not CANCEL.fullmatch(observed['text'].strip())):
                raise ValueError('Cancellation needs an explicit user stop instruction')
        if status in ('blocked', 'needs_user') and normalized(summary) not in normalized(draft):
            raise ValueError('Closing response must name the concrete blocker or required user decision')
    for obligation in required:
        matching = [item for item in items if item['source'] == obligation['source'] and
                    (obligation['kind'] == 'request' or obligation['quote'] in item['quote'])]
        if not matching:
            raise ValueError('Unreviewed ' + obligation['kind'] + ': ' + obligation['source'])
        if obligation['kind'] == 'promise' and any(item['status'] == 'answered' for item in matching):
            raise ValueError('A promised action cannot be closed as a conversational answer')
    return review


def state_path(root, session, directory=None):
    if not isinstance(session, str) or not session:
        raise ValueError('A nonempty session_id is required')
    key = hashlib.sha256((os.path.normcase(str(Path(root).resolve())) + '\0' + session).encode()).hexdigest()
    parent = Path(directory or os.environ.get('FLEET_COMPLETION_STATE_DIR') or Path.home() / '.fleet' / 'completion')
    return parent / (key + '.json')


def save(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix='.completion-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
            json.dump(state, stream, ensure_ascii=False)
            stream.write('\n')
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


# Stop-check outcomes for Fleet metrics: one JSON line per check, no request or review text.
REASONS = (('The host did not supply transcript_path', 'no_transcript'),
           ('No evidence-linked completion review', 'no_review'),
           ('The request or execution evidence changed', 'evidence_changed'),
           ('The --review call', 'review_chained'),
           ('Malformed transcript', 'transcript_malformed'))


def log_check(path, root, outcome, error=None):
    """Append this Stop check to <state dir>/events/YYYY-MM.jsonl; a logging failure never changes the gate's answer."""
    try:
        reason = None if error is None else next(
            (code for prefix, code in REASONS if str(error).startswith(prefix)), 'review_invalid')
        utc = datetime.now(timezone.utc).isoformat()
        folder = path.parent / 'events'
        folder.mkdir(parents=True, exist_ok=True)
        with open(folder / (utc[:7] + '.jsonl'), 'a', encoding='utf-8') as stream:
            stream.write(json.dumps({'utc': utc, 'root': str(root), 'session': path.stem[:24],
                                     'outcome': outcome, 'reason_code': reason}) + '\n')
    except OSError:
        pass


def handle(root, event, directory=None):
    kind = event.get('hook_event_name')
    path = state_path(root, event.get('session_id'), directory)
    state = json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {}
    state.update({'root': str(root), 'session_id': event['session_id']})
    if event.get('transcript_path'):
        state['transcript'] = event['transcript_path']
    if kind in ('SessionEnd', 'Interrupt'):
        state['interrupted'] = kind == 'Interrupt'
        save(path, state)
        return {}
    if kind in ('SessionStart', 'UserPromptSubmit'):
        save(path, state)
        return {'hookSpecificOutput': {'hookEventName': kind, 'additionalContext':
            'Use turn-completion before the final response. Finish authorized work and promises, '
            'or show the concrete blocker. Recommend a next action with its reason; do not invent work. '
            'Completion session key: ' + path.stem + '.'}}
    if kind != 'Stop':
        raise ValueError('Unsupported completion event: ' + str(kind))
    try:
        if not state.get('transcript'):
            raise ValueError('The host did not supply transcript_path; completion cannot be verified')
        entries = transcript(state['transcript'])
        request, required = obligations(entries)
        latest = [item for item in required if item['kind'] == 'request'][-1]
        if CANCEL.fullmatch(latest['quote'].strip()):
            state['cancelled'] = latest['source']
            state['required'] = []
            state.pop('review', None)
            save(path, state)
            log_check(path, root, 'stood_down')
            return {}
        request, required = obligations(entries, state.get('required', []))
        state['required'] = required
        review = state.get('review')
        if not review:
            raise ValueError('No evidence-linked completion review is recorded')
        validate_review(review, entries, event.get('last_assistant_message') or '', required)
        own = state.get('own_calls', [])
        if state.get('fingerprint') != fingerprint(entries, own):
            reviewed = set(state.get('reviewed', []))
            later = [entry['id'] for entry in entries if entry['kind'] == 'result' and
                     entry.get('call') not in own and entry['id'] not in reviewed] if 'reviewed' in state else []
            raise ValueError('The request or execution evidence changed after review' +
                             (' (new results ' + ', '.join(later[:5]) + '; record --review as the last tool call)'
                              if later else ''))
        chained = chained_after_review(entries, own)
        if chained:
            raise ValueError('The --review call ' + chained + ' printed more than its confirmation; '
                             'run --review as a tool call of its own, the last one of the turn')
        state['accepted'] = request['id']
        state['required'] = [item for item in required if any(
            disposition['source'] == item['source'] and disposition['status'] in ('blocked', 'needs_user')
            for disposition in review['items'])]
        save(path, state)
        log_check(path, root, 'pass')
        return {}
    except (ValueError, OSError) as error:
        state['pending'] = str(error)
        save(path, state)
        log_check(path, root, 'block', error)
        return {'decision': 'block', 'reason': MARKER + ' ' + str(error) + '. '
            'Use the turn-completion skill. Inspect scripts/fleet_completion.py --status --session-key '
            + path.stem + ' (or the installed global skill runtime). Finish runnable authorized work; '
            'record dispositions and actual result references with --review FILE --session-key ' + path.stem
            + '. Do not repeat a promise, invent success, change scope, or bypass the gate. '
            'If execution is genuinely blocked, include the observed blocker and required next action '
            'in the reviewed final response. A repeated Stop is not an exemption.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default=os.getcwd())
    parser.add_argument('--state-dir')
    parser.add_argument('--session-key')
    commands = parser.add_mutually_exclusive_group()
    commands.add_argument('--status', action='store_true')
    commands.add_argument('--inspect')
    commands.add_argument('--review', type=Path)
    arguments = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    root = Path(arguments.root).resolve()
    try:
        if arguments.status or arguments.inspect or arguments.review:
            if not arguments.session_key or not re.fullmatch(r'[a-f0-9]{64}', arguments.session_key):
                raise ValueError('Expected the completion session key provided by the hook')
            directory = Path(arguments.state_dir or os.environ.get('FLEET_COMPLETION_STATE_DIR') or Path.home() / '.fleet' / 'completion')
            path = directory / (arguments.session_key + '.json')
            state = json.loads(path.read_text(encoding='utf-8'))
            if Path(state['root']).resolve() != root:
                raise ValueError('Completion session belongs to a different workspace')
            calls = {}
            entries = transcript(state['transcript'], calls)
            request, required = obligations(entries, state.get('required', []))
            if arguments.status:
                result = {'session_key': path.stem, 'request': request['id'], 'required': required,
                          'results': [{'source': entry['id'], 'error': entry.get('error', False)}
                                      for entry in entries if entry['kind'] == 'result'], 'transcript': state['transcript']}
            elif arguments.inspect:
                result = next((entry for entry in entries if entry['id'] == arguments.inspect), None)
                if result is None:
                    raise ValueError('Unknown transcript source')
            else:
                record(state, json.loads(arguments.review.read_text(encoding='utf-8')), entries, calls)
                save(path, state)
                result = {'status': 'completion_review_recorded', 'session_key': path.stem}
        else:
            event = json.load(sys.stdin)
            root = Path(event.get('cwd') or root).resolve()
            result = handle(root, event, arguments.state_dir)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (ValueError, OSError, KeyError, TypeError) as error:
        print(json.dumps({'decision': 'block', 'reason': MARKER + ' verification failed: ' + str(error)}))
        return 1 if arguments.status or arguments.inspect or arguments.review else 0


if __name__ == '__main__':
    raise SystemExit(main())
