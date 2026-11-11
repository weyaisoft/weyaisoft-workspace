# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
'''Riker settings and source bindings (read-only).

Trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006

All actions are read-only. No imports from memory_scout to avoid cycles.
All callers pass an absolute root Path. Pending-journal checks are managed by the facade.
'''
from __future__ import annotations

import copy
import re
import string
from pathlib import Path, PurePosixPath

from riker_io import RikerError, ROOT, safe_path, strict_load, encode, sha, file_hash, schema, validate

SETTINGS_FILE = 'scout-settings.json'
SETTINGS_SCHEMA = 'riker-settings.schema.json'
TRACEABILITY_FILE = 'PRD/traceability.json'
SCHEMA_DIR = 'templates/schemas'
SCHEMA_SUFFIX = '.schema.json'
ALLOWED_DIRS = ('PRD', 'records')
FORMAT_SUFFIXES = {'json': ('.json',), 'yaml': ('.yaml', '.yml')}
_SECRET = re.compile('(credential|secret|password|token|private|key)', re.IGNORECASE)
_NAME_CHARS = set(string.ascii_letters + string.digits + '-_.')


def _b(path, schema_name):
    return {'path': path, 'format': 'json', 'schema': schema_name}


DEFAULT_BINDINGS = {}
for _r in ('memory', 'tracking', 'decisions', 'patterns', 'changelog'):
    DEFAULT_BINDINGS[_r] = _b(_r + '.json', _r + SCHEMA_SUFFIX)
for _r in ('brainstorm', 'prd', 'architecture', 'implementation'):
    DEFAULT_BINDINGS[_r] = _b('PRD/' + _r + '.json', 'planning.schema.json')
DEFAULT_BINDINGS['adoption'] = _b('PRD/adoption.json', 'adoption.schema.json')
DEFAULT_BINDINGS['rules'] = _b('rules.json', 'riker-rules.schema.json')
del _r

ROLES = tuple(DEFAULT_BINDINGS)
BINDING_KEYS = ('path', 'format', 'schema')
SETTINGS_KEYS = ('schema_version', 'revision', 'features', 'bindings')
OPTIONAL_SETTINGS_KEYS = ('guard_limits',)
GUARD_HOSTS = ('codex', 'claude')
# TypeSafe documents 32k per-question, 64k per-request and 262k long-context
# tokens for Jev 1.14. The 18,000-byte action caps come from the 2026-11-02
# calibration (PRD/guard-size-calibration.jsonl): every planted violation was
# blocked up to 17,707 action bytes, 89% from 19,792 to 26,091 and 64% from
# 36,604 to 51,339. Long context blocked no more violations than the default
# context at the same size, so it is off for both hosts.
DEFAULT_GUARD_LIMITS = {
    'classifier_models': {
        'jev-1.14.0': {'per_question_tokens': 32000, 'per_request_tokens': 64000,
                       'long_context_tokens': 262000},
    },
    'hosts': {
        'codex': {'max_action_bytes': 18000, 'long_context': False},
        'claude': {'max_action_bytes': 18000, 'long_context': False},
    },
}

FEATURE_SPEC = {
    'retrieval': (bool, None),
    'compaction_replay': (bool, None),
    'patterns': (bool, None),
    'monitoring': (bool, None),
    'guard': (str, ('off', 'advisory', 'enforce')),
    'scout_emphasis': (str, ('balanced', 'rules-first')),
    'pin_rules': (bool, None),
}


def defaults():
    return {
        'schema_version': 1,
        'revision': 0,
        'features': {
            'retrieval': True,
            'compaction_replay': True,
            'patterns': True,
            'monitoring': True,
            'guard': 'enforce',
            'scout_emphasis': 'balanced',
            'pin_rules': False,
        },
        'bindings': copy.deepcopy(DEFAULT_BINDINGS),
        'guard_limits': copy.deepcopy(DEFAULT_GUARD_LIMITS),
    }


def guard_limits(doc):
    """Configured guard limits, or the built-in defaults when the optional section is absent."""
    return copy.deepcopy(doc.get('guard_limits', DEFAULT_GUARD_LIMITS))


def _default_rules():
    return {'schema_version': 1, 'revision': 0, 'rules': []}


def _err(msg):
    raise RikerError('settings: ' + msg)


def _is_int(v):
    return type(v) is int


def _load_schema(base, name):
    return schema(base, name)


def schema_hashes(root, extra=()):
    # Snapshot local schema files (None when absent, so a new local shadow of the ROOT fallback conflicts).
    root = Path(root)
    names = {SETTINGS_SCHEMA} | {b['schema'] for b in DEFAULT_BINDINGS.values()}
    names |= {n for n in extra if isinstance(n, str)}
    d = Path(safe_path(root, SCHEMA_DIR))
    if d.is_dir():
        names |= {p.name for p in d.iterdir() if p.name.endswith(SCHEMA_SUFFIX) and p.is_file()}
    out = {}
    for n in sorted(names):
        if not n or n.startswith('.') or PurePosixPath(n).name != n or not set(n) <= _NAME_CHARS:
            continue
        rel = SCHEMA_DIR + '/' + n
        out[rel] = file_hash(root, rel) if Path(safe_path(root, rel)).is_file() else None
    return out


def _exact_keys(obj, keys, label):
    if not isinstance(obj, dict):
        _err(label + ' must be an object')
    got = set(obj)
    want = set(keys)
    if got != want:
        missing = sorted(want - got)
        extra = len(got - want)
        _err('%s keys mismatch (missing=%s unknown_count=%d)' % (label, missing, extra))


def _check_features(features):
    _exact_keys(features, FEATURE_SPEC, 'features')
    for name, (typ, enum) in FEATURE_SPEC.items():
        value = features[name]
        if typ is bool:
            if not isinstance(value, bool):
                _err('feature %s must be boolean' % name)
        else:
            if not isinstance(value, str) or value not in enum:
                _err('feature %s must be one of %s' % (name, list(enum)))


def _check_path(root, role, path, fmt):
    label = 'binding %s path' % role
    if not isinstance(path, str) or not path:
        _err(label + ' must be a non-empty string')
    if path.startswith('/') or chr(92) in path or ':' in path:
        _err(label + ' must be a relative POSIX path')
    pp = PurePosixPath(path)
    if str(pp) != path:
        _err(label + ' must be normalized')
    parts = pp.parts
    for part in parts:
        if part in ('', '.', '..') or part.startswith('.'):
            _err(label + ' may not contain dot components or dotfiles')
        if _SECRET.search(part):
            _err(label + ' may not reference credential-like names')
    if len(parts) == 1:
        pass
    elif len(parts) == 2 and parts[0] in ALLOWED_DIRS:
        pass
    else:
        _err(label + ' must be in the project root, PRD/ or records/')
    if fmt not in FORMAT_SUFFIXES:
        _err('binding %s format must be json or yaml' % role)
    if pp.suffix.lower() not in FORMAT_SUFFIXES[fmt]:
        _err(label + ' suffix does not match format ' + fmt)
    safe_path(root, path)


def _check_schema_name(role, name):
    label = 'binding %s schema' % role
    if not isinstance(name, str) or not name.endswith(SCHEMA_SUFFIX):
        _err(label + ' must be a *.schema.json basename')
    if len(name) <= len(SCHEMA_SUFFIX) or name.startswith('.'):
        _err(label + ' must be a *.schema.json basename')
    if PurePosixPath(name).name != name or not set(name) <= _NAME_CHARS:
        _err(label + ' must be a plain basename')
    if _SECRET.search(name):
        _err(label + ' may not reference credential-like names')


def _shared_tasks(bindings, role, other):
    return ({role, other} == {'memory', 'tracking'}
            and bindings['memory'] == bindings['tracking'])


def _check_bindings(root, bindings, on_disk):
    _exact_keys(bindings, ROLES, 'bindings')
    seen = {}
    forbidden = {SETTINGS_FILE.casefold(), TRACEABILITY_FILE.casefold()}
    default_paths = {r: b['path'].casefold() for r, b in DEFAULT_BINDINGS.items()}
    for role in ROLES:
        b = bindings[role]
        _exact_keys(b, BINDING_KEYS, 'binding ' + role)
        fmt = b['format']
        if not isinstance(fmt, str) or fmt not in FORMAT_SUFFIXES:
            _err('binding %s format must be json or yaml' % role)
        _check_path(root, role, b['path'], fmt)
        _check_schema_name(role, b['schema'])
        key = b['path'].casefold()
        if key in forbidden:
            _err('binding %s may not target %s' % (role, b['path']))
        for other, dpath in default_paths.items():
            if other != role and dpath == key and not _shared_tasks(bindings, role, other):
                _err('binding %s may not target default source of %s' % (role, other))
        if key in seen and not _shared_tasks(bindings, role, seen[key]):
            _err('bindings %s and %s share path %s' % (seen[key], role, b['path']))
        seen[key] = role
        if on_disk:
            spath = safe_path(root, SCHEMA_DIR + '/' + b['schema'])
            if not Path(spath).is_file():
                _err('binding %s schema %s not found' % (role, b['schema']))
            _load_schema(root, b['schema'])


def _check_guard_limits(limits):
    for model, entry in limits['classifier_models'].items():
        if not (entry['per_question_tokens'] <= entry['per_request_tokens'] <= entry['long_context_tokens']):
            _err('guard_limits for %s must satisfy per_question <= per_request <= long_context' % model)


def check_settings(root, doc, on_disk=True):
    if not isinstance(doc, dict):
        _err('document must be an object')
    validate(root, doc, SETTINGS_SCHEMA)
    _exact_keys({k: v for k, v in doc.items() if k not in OPTIONAL_SETTINGS_KEYS}, SETTINGS_KEYS, 'settings')
    if 'guard_limits' in doc:
        _check_guard_limits(doc['guard_limits'])
    if not _is_int(doc['schema_version']) or doc['schema_version'] != 1:
        _err('schema_version must be integer 1')
    rev = doc['revision']
    minimum = 1 if on_disk else 0
    if not _is_int(rev) or rev < minimum:
        _err('revision must be an integer >= %d' % minimum)
    _check_features(doc['features'])
    _check_bindings(root, doc['bindings'], on_disk)
    return doc


def _settings_path(root):
    return Path(safe_path(root, SETTINGS_FILE))


def load_settings(root):
    path = _settings_path(root)
    if not path.exists():
        doc = defaults()
        check_settings(root, doc, on_disk=False)
        return doc
    doc = strict_load(path.read_bytes().decode('utf-8-sig'), 'json')
    check_settings(root, doc, on_disk=True)
    return doc


def binding(root, role, settings=None):
    if not isinstance(role, str) or role not in DEFAULT_BINDINGS:
        raise RikerError('unknown role: %r' % (role,))
    if settings is None:
        settings = load_settings(root)
    return copy.deepcopy(settings['bindings'][role])


def load_record(root, role, settings=None, validate_data=True):
    b = binding(root, role, settings)
    path = Path(safe_path(root, b['path']))
    if not path.exists():
        if role == 'rules':
            return _default_rules()
        raise RikerError('%s source missing: %s' % (role, b['path']))
    doc = strict_load(path.read_bytes().decode('utf-8-sig'), b['format'])
    if not isinstance(doc, dict):
        raise RikerError('%s source must be an object: %s' % (role, b['path']))
    if validate_data:
        builtin_role = 'memory' if role == 'tracking' and _shared_tasks(settings['bindings'], role, 'memory') else role
        builtin = DEFAULT_BINDINGS[builtin_role]['schema']
        validate(ROOT, doc, builtin)
        validate(root, doc, b['schema'])
    return doc


def observed(root):
    spath = _settings_path(root)
    settings = load_settings(root)
    if spath.exists():
        settings_hash = file_hash(root, SETTINGS_FILE)
    else:
        settings_hash = sha(encode(defaults()))
    rb = settings['bindings']['rules']
    rpath = Path(safe_path(root, rb['path']))
    if rpath.exists():
        rules = load_record(root, 'rules', settings)
        rules_revision = rules.get('revision', 0)
        rules_hash = file_hash(root, rb['path'])
    else:
        rules_revision = 0
        rules_hash = sha(encode(_default_rules()))
    return {
        'settings_revision': settings['revision'],
        'settings_hash': settings_hash,
        'rules_revision': rules_revision,
        'rules_hash': rules_hash,
        'schemas_hash': sha(encode({name: schema(root, name) for name in sorted(
            {SETTINGS_SCHEMA} | {b['schema'] for b in settings['bindings'].values()})})),
    }
