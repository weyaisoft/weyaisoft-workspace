# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
#!/usr/bin/env python3
# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
'''Managed rule storage, rendering and change preview for AGENTS.md / CLAUDE.md.

Trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008
REQ-0010 ARC-0006 IMP-0006
'''
import copy
import hashlib
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

from riker_io import RikerError, safe_path, strict_load, encode, sha, file_hash, validate
from riker_config import load_record, load_settings, binding, schema_hashes
from riker_journal import preview, pending
from riker_inventory import inventory, blocks, split_region, BEGIN, END, unmanaged_text

__all__ = ['load', 'render', 'verify_published', 'rule_preview', 'guard_sources',
           'explicit_store', 'scout_rules', 'inventory', 'unmanaged_text', 'TARGETS', 'MODES']

NL = chr(10)
CR = chr(13)
TAB = chr(9)
BOM = bytes((0xEF, 0xBB, 0xBF))
TARGETS = ('AGENTS.md', 'CLAUDE.md')
MODES = ('guidance', 'advisory', 'enforce')
STORE_KEYS = frozenset(('schema_version', 'revision', 'rules'))
RULE_KEYS = frozenset(('id', 'revision', 'title', 'text', 'category', 'mode', 'enabled',
                       'deleted', 'targets', 'sources', 'history'))
EDITABLE = ('title', 'text', 'category', 'mode', 'enabled', 'targets')
CANONICAL = ('id', 'revision', 'title', 'text', 'category', 'mode', 'targets')
SCHEMA_NAME = 'riker-rules.schema.json'
SETTINGS = 'scout-settings.json'
_ID = re.compile('^RUL-[0-9a-f]{32}$')
_BAD_SEPARATORS = (0x85, 0x2028, 0x2029)
META = '<!-- riker:rules-meta revision={} hash={} -->'
RULE_MARK = '<!-- riker:rule id={} mode={} -->'


def _err(code, msg, status=400):
    return RikerError(code, msg, status=status)


def _drift(msg):
    return RikerError('rules_drift', msg, status=409)


def _now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def _int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _bytes(data):
    return data.encode('utf-8') if isinstance(data, str) else data


def _safe_text(value, field, single_line=False, required=False):
    if not isinstance(value, str):
        raise _err('invalid_rules', f'{field} must be a string')
    if required and not value.strip():
        raise _err('invalid_rules', f'{field} must not be empty')
    if BEGIN in value or END in value:
        raise _err('invalid_rules', f'{field} must not contain the managed rules delimiter')
    for ch in value:
        o = ord(ch)
        if ch == TAB or (ch == NL and not single_line):
            continue
        if o < 32 or o == 127 or o in _BAD_SEPARATORS:
            raise _err('invalid_rules', f'{field} contains a forbidden control character')


def _check_rule(rule):
    if not isinstance(rule, dict) or set(rule) != RULE_KEYS:
        raise _err('invalid_rules', 'rule fields must be exactly: ' + ', '.join(sorted(RULE_KEYS)))
    if not isinstance(rule['id'], str) or not _ID.match(rule['id']):
        raise _err('invalid_rules', 'rule id must match RUL-<uuid hex>')
    rid = rule['id']
    if not _int(rule['revision']) or rule['revision'] < 1:
        raise _err('invalid_rules', f'{rid}: revision must be an integer >= 1')
    _safe_text(rule['title'], 'title', single_line=True, required=True)
    _safe_text(rule['text'], 'text', required=True)
    if not rule['text'].split(NL)[0].strip():
        raise _err('invalid_rules', f'{rid}: text must start with a non-blank line')
    _safe_text(rule['category'], 'category', single_line=True)
    if rule['mode'] not in MODES:
        raise _err('invalid_rules', f'{rid}: mode must be one of ' + ', '.join(MODES))
    for key in ('enabled', 'deleted'):
        if not isinstance(rule[key], bool):
            raise _err('invalid_rules', f'{rid}: {key} must be a boolean')
    if rule['deleted'] and rule['enabled']:
        raise _err('invalid_rules', f'{rid}: deleted rules cannot be enabled')
    targets = rule['targets']
    if (not isinstance(targets, list) or not targets
            or any(t not in TARGETS for t in targets) or len(set(targets)) != len(targets)):
        raise _err('invalid_rules', f'{rid}: targets must be a non-empty unique list of AGENTS.md / CLAUDE.md')
    for key in ('sources', 'history'):
        if not isinstance(rule[key], list) or any(not isinstance(x, dict) for x in rule[key]):
            raise _err('invalid_rules', f'{rid}: {key} must be a list of objects')


def _check(store):
    if not isinstance(store, dict) or set(store) != STORE_KEYS:
        raise _err('invalid_rules', 'rules store fields must be exactly schema_version, revision, rules')
    if not _int(store['schema_version']) or store['schema_version'] != 1:
        raise _err('invalid_rules', 'unsupported rules schema_version')
    if not _int(store['revision']) or store['revision'] < 0:
        raise _err('invalid_rules', 'store revision must be an integer >= 0')
    if not isinstance(store['rules'], list):
        raise _err('invalid_rules', 'rules must be a list')
    seen = set()
    for rule in store['rules']:
        _check_rule(rule)
        if rule['id'] in seen:
            raise _err('invalid_rules', 'duplicate rule id ' + rule['id'])
        seen.add(rule['id'])
    if store['rules'] and store['revision'] < 1:
        raise _err('invalid_rules', 'store revision must be >= 1 when rules exist')


def _default():
    return {'schema_version': 1, 'revision': 0, 'rules': []}


def _rules_rel(root):
    return binding(root, 'rules')['path']


def _fh(root, rel):
    p = safe_path(root, rel)
    return file_hash(root, rel) if p.is_file() else None


def _decode(raw, path):
    bom = raw.startswith(BOM)
    body = raw[len(BOM):] if bom else raw
    try:
        return bom, body.decode('utf-8')
    except UnicodeDecodeError:
        raise _err('invalid_source', f'{path} is not valid UTF-8', 409)


def load(root):
    pending(root)
    present = safe_path(root, _rules_rel(root)).is_file()
    rec = load_record(root, 'rules')
    if present:
        validate(root, rec, SCHEMA_NAME)
    if not rec:
        rec = _default()
    _check(rec)
    return rec


def _target_rules(store, target):
    return [r for r in store['rules']
            if r['enabled'] and not r['deleted'] and target in r['targets']]


def _targeted(store, target):
    return any(target in r['targets'] for r in store['rules'])


def _digest(rules):
    data = _bytes(encode([{k: r[k] for k in CANONICAL} for r in rules]))
    return hashlib.sha256(data).hexdigest()


def _heading(category):
    return category.strip().replace('#', chr(92) + '#')


def _bullet(text):
    lines = text.split(NL)
    out = ['- ' + lines[0]]
    for ln in lines[1:]:
        if not ln or ln[:1] in (' ', TAB):
            out.append(ln)
        else:
            out.append('  ' + ln)
    return out


def _inner(store, target):
    rules = _target_rules(store, target)
    out = [META.format(store['revision'], _digest(rules))]
    groups = {}
    for r in rules:
        groups.setdefault(r['category'], []).append(r)
    for cat, members in groups.items():
        if cat.strip():
            out.append('')
            out.append('### ' + _heading(cat))
        out.append('')
        for r in members:
            out.append(RULE_MARK.format(r['id'], r['mode']))
            out.extend(_bullet(r['text']))
    return ''.join(ln + NL for ln in out)


def render(store, target):
    if target not in TARGETS:
        raise _err('invalid_target', f'unsupported target {target}')
    return BEGIN + NL + _inner(store, target) + END + NL


def verify_published(root, store=None):
    if store is None:
        store = load(root)
    for target in TARGETS:
        targeted = _targeted(store, target)
        p = safe_path(root, target)
        if not p.is_file():
            if targeted:
                raise _drift(f'{target} is missing but stored rules target it')
            continue
        _, text = _decode(p.read_bytes(), target)
        _, inner = split_region(text)
        if inner is None:
            if targeted:
                raise _drift(f'{target} is missing its managed rules region')
            continue
        if not targeted:
            raise _drift(f'{target} has a managed rules region but no stored rule targets it')
        if inner != _inner(store, target):
            raise _drift(f'{target} managed rules region differs from the rule store')
    return True


def _snapshot(rule, action, now):
    prior = {k: copy.deepcopy(v) for k, v in rule.items() if k != 'history'}
    rule['history'].append({'utc': now, 'action': action, 'prior': prior})
    rule['revision'] += 1


def _fields(payload, allowed):
    extra = set(payload) - set(allowed)
    if extra:
        raise _err('invalid_payload', 'unsupported fields: %d' % len(extra))


def _find(store, rid):
    for r in store['rules']:
        if r['id'] == rid:
            return r
    raise _err('unknown_rule', f'unknown rule {rid}', 404)


def _mode(payload):
    mode = payload.get('mode')
    if mode not in MODES:
        raise _err('mode_required', 'an explicit mode is required: guidance, advisory or enforce')
    return mode


def _first_line(text):
    return text.split(NL)[0].strip()[:80] if isinstance(text, str) else ''


def _create(new, payload, now):
    _fields(payload, EDITABLE)
    mode = _mode(payload)
    text = payload.get('text')
    rule = {
        'id': 'RUL-' + uuid.uuid4().hex, 'revision': 1,
        'title': payload.get('title', _first_line(text)),
        'text': text, 'category': payload.get('category', ''),
        'mode': mode, 'enabled': payload.get('enabled', True), 'deleted': False,
        'targets': copy.deepcopy(payload.get('targets', list(TARGETS))),
        'sources': [{'kind': 'created', 'utc': now}], 'history': [],
    }
    new['rules'].append(rule)


def _update(new, payload, now):
    _fields(payload, ('id',) + EDITABLE)
    rule = _find(new, payload.get('id'))
    if rule['deleted']:
        raise _err('rule_deleted', 'restore the rule before editing it', 409)
    changes = {k: payload[k] for k in EDITABLE if k in payload}
    if not changes:
        raise _err('invalid_payload', 'no editable fields supplied')
    if 'mode' in changes:
        _mode(changes)
    _snapshot(rule, 'update', now)
    for k, v in changes.items():
        rule[k] = copy.deepcopy(v)


def _delete(new, payload, now):
    _fields(payload, ('id',))
    rule = _find(new, payload.get('id'))
    if rule['deleted']:
        raise _err('rule_deleted', 'rule is already deleted', 409)
    _snapshot(rule, 'delete', now)
    rule['deleted'] = True
    rule['enabled'] = False


def _restore(new, payload, now):
    _fields(payload, ('id',))
    rule = _find(new, payload.get('id'))
    if not rule['deleted']:
        raise _err('rule_not_deleted', 'rule is not deleted', 409)
    prior = None
    for entry in reversed(rule['history']):
        snap = entry.get('prior')
        if isinstance(snap, dict) and snap.get('deleted') is False:
            prior = snap
            break
    if prior is None:
        raise _err('no_restore_point', 'no non-deleted history snapshot to restore', 409)
    _snapshot(rule, 'restore', now)
    for k in EDITABLE:
        if k in prior:
            rule[k] = copy.deepcopy(prior[k])
    rule['deleted'] = False


def _adopt(root, new, payload, now, texts):
    _fields(payload, ('candidate_id', 'mode', 'title', 'text', 'category', 'enabled',
                      'targets', 'acknowledge_divergence'))
    cid = payload.get('candidate_id')
    cand = next((c for c in inventory(root) if c.get('id') == cid), None)
    if cand is None:
        raise _err('unknown_candidate', f'unknown candidate {cid}', 404)
    if not cand.get('editable'):
        raise _err('candidate_readonly', cand.get('readonly_reason') or 'candidate is read-only', 409)
    mode = _mode(payload)
    if cand.get('divergent') and payload.get('acknowledge_divergence') is not True:
        raise _err('divergence_unacknowledged',
                   'candidate diverges from similar rules; set acknowledge_divergence to adopt it unmerged', 409)
    srcs = cand['sources']
    paths = {s['path'] for s in srcs}
    text = payload.get('text', cand['text'])
    if not isinstance(text, str):
        raise _err('invalid_rules', 'text must be a string')
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    rule = {
        'id': 'RUL-' + uuid.uuid4().hex, 'revision': 1,
        'title': payload.get('title', cand.get('title') or _first_line(text)),
        'text': text, 'category': payload.get('category', cand.get('category', '')),
        'mode': mode, 'enabled': payload.get('enabled', True), 'deleted': False,
        'targets': copy.deepcopy(payload.get('targets', [t for t in TARGETS if t in paths])),
        'sources': [{'kind': 'adopted', 'candidate_id': cid, 'path': s['path'],
                     'line': s['line'], 'block_hash': s['block_hash'], 'adopted_utc': now}
                    for s in srcs],
        'history': [],
    }
    new['rules'].append(rule)
    by_path = {}
    for s in srcs:
        by_path.setdefault(s['path'], []).append(s)
    for path, spans in by_path.items():
        if path not in TARGETS:
            raise _err('candidate_readonly', f'{path} is not a root rule source', 409)
        raw = safe_path(root, path).read_bytes()
        if raw.startswith(BOM):
            raise _err('bom_unsupported', f'{path} starts with a UTF-8 BOM; adoption is unsupported until offsets account for it', 409)
        _, body = _decode(raw, path)
        for s in sorted(spans, key=lambda x: x['start'], reverse=True):
            seg = body[s['start']:s['end']]
            if hashlib.sha256(seg.encode('utf-8')).hexdigest() != s['block_hash']:
                raise _drift(f'{path} changed since inventory; refresh and retry')
            body = body[:s['start']] + body[s['end']:]
        texts[path] = (False, body)


def _place(text, region):
    lines = text.splitlines(keepends=True)
    b = e = None
    for i, ln in enumerate(lines):
        body = ln.rstrip(CR + NL)
        if body == BEGIN:
            b = i
        elif body == END:
            e = i
    if b is None or e is None:
        if region is None:
            return text
        if lines and lines[-1] == lines[-1].rstrip(CR + NL):
            text += NL
        return text + region
    if region is None:
        return ''.join(lines[:b] + lines[e + 1:])
    end_line = lines[e]
    term = end_line[len(end_line.rstrip(CR + NL)):]
    return ''.join(lines[:b]) + region[:-1] + term + ''.join(lines[e + 1:])


def rule_preview(root, op, payload, base_hash):
    pending(root)
    if not isinstance(payload, dict):
        raise _err('invalid_payload', 'payload must be an object')
    schemas = schema_hashes(root)
    rel = _rules_rel(root)
    if _fh(root, rel) != base_hash:
        raise RikerError('stale_rules', 'rules store changed; reload and retry', status=409)
    store = load(root)
    verify_published(root, store)
    expected = {}
    for name in (SETTINGS, rel) + TARGETS:
        expected[name] = _fh(root, name)
    expected.update(schemas)
    new = copy.deepcopy(store)
    now = _now()
    texts = {}
    warnings = []
    if op == 'create':
        _create(new, payload, now)
    elif op == 'update':
        _update(new, payload, now)
    elif op == 'delete':
        _delete(new, payload, now)
    elif op == 'restore':
        _restore(new, payload, now)
    elif op == 'adopt':
        _adopt(root, new, payload, now, texts)
    else:
        raise _err('invalid_operation', f'unsupported rules operation {op}')
    new['revision'] += 1
    _check(new)
    validate(root, new, SCHEMA_NAME)
    validate(root, new, binding(root, 'rules')['schema'])
    changes = {}
    for target in TARGETS:
        want = _targeted(new, target)
        p = safe_path(root, target)
        if target in texts:
            bom, text = texts[target]
        elif p.is_file():
            bom, text = _decode(p.read_bytes(), target)
        else:
            if want:
                changes[target] = render(new, target).encode('utf-8')
                warnings.append(f'{target} will be created')
            continue
        updated = _place(text, render(new, target) if want else None)
        if target in texts or updated != text:
            changes[target] = (BOM if bom else b'') + updated.encode('utf-8')
    changes[rel] = _bytes(encode(new, binding(root, 'rules')['format']))
    result = preview(root, changes, expected, 'rules:' + op)
    if isinstance(result, dict):
        result['rules_revision'] = new['revision']
        result['warnings'] = list(result.get('warnings') or []) + warnings
    return result


def _managed_entries(store, rel, modes):
    return [{'key': 'managed_' + r['id'], 'source': rel, 'ref': r['id'],
             'text': r['text'], 'mode': r['mode']}
            for r in store['rules']
            if r['enabled'] and not r['deleted'] and r['mode'] in modes]


def guard_sources(root):
    store = load(root)
    verify_published(root, store)
    rel = _rules_rel(root)
    out = []
    p = safe_path(root, 'AGENTS.md')
    has_agents = p.is_file()
    if has_agents:
        _, text = _decode(p.read_bytes(), 'AGENTS.md')
        for blk in blocks(text, 'AGENTS.md'):
            line = blk['line']
            out.append({'key': f'rule_{line}', 'source': 'AGENTS.md', 'ref': f'line:{line}',
                        'text': blk['text'], 'mode': 'legacy'})
    managed = _managed_entries(store, rel, ('advisory', 'enforce'))
    if not has_agents and not managed and not explicit_store(root, store):
        raise RikerError('no_rules', 'no AGENTS.md rules and no managed guard rules', status=404)
    return {entry['key']: {k: v for k, v in entry.items() if k != 'key'}
            for entry in out + managed}


def explicit_store(root, store=None):
    # Intentional canonical configuration: the bound store exists with a committed revision.
    if store is None:
        store = load(root)
    return safe_path(root, _rules_rel(root)).is_file() and store['revision'] >= 1


def scout_rules(root):
    store = load(root)
    verify_published(root, store)
    rel = _rules_rel(root)
    return [{k: e[k] for k in ('source', 'ref', 'text', 'mode')}
            for e in _managed_entries(store, rel, MODES)]
