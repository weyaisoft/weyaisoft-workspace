# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
"""Riker integration facade over riker_io, riker_config and riker_journal.

Trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008
REQ-0010 ARC-0006 IMP-0006
"""
import copy
import json
from pathlib import Path

import riker_config as config
import riker_journal as _journal
from riker_io import (ROOT, RikerError, encode, file_hash, safe_path, schema,
                      sha, strict_load, validate)

preview, apply, journal, recover = (_journal.preview, _journal.apply,
                                    _journal.journal, _journal.recover)
DEFAULT_BINDINGS = config.DEFAULT_BINDINGS
defaults = config.defaults

SETTINGS = 'scout-settings.json'
SEMANTIC_DOCS = ('AGENTS.md', 'CLAUDE.md')
SCHEMA_DIR = 'templates/schemas'
WORKING_ROLES = ('memory', 'tracking', 'decisions', 'patterns', 'changelog')
FORMATS = ('json', 'yaml')
YAML_WARNING = ('YAML comments/formatting are not retained in converted data; '
                'original is kept in transaction backup.')

__all__ = ['RikerError', 'ROOT', 'safe_path', 'strict_load', 'encode', 'sha',
           'file_hash', 'schema', 'validate', 'preview', 'apply', 'journal',
           'recover', 'DEFAULT_BINDINGS', 'defaults', 'load_settings',
           'binding', 'load_record', 'observed', 'settings_preview',
           'migration_preview']


def _blocked(root):
    if _journal.pending(Path(root)):
        raise RikerError('pending_transaction', 'unresolved transaction must be recovered', 409)


def load_settings(root):
    _blocked(root)
    return config.load_settings(Path(root))


def binding(root, role, settings=None):
    if settings is None:
        settings = load_settings(root)
    return config.binding(Path(root), role, settings)


def load_record(root, role, settings=None, validate_data=True):
    _blocked(root)
    return config.load_record(Path(root), role, settings, validate_data)


def observed(root):
    _blocked(root)
    return config.observed(Path(root))


def _base_expected(root):
    rules_path = config.binding(root, 'rules')['path']
    expected = {SETTINGS: file_hash(root, SETTINGS), rules_path: file_hash(root, rules_path)}
    for name in SEMANTIC_DOCS:
        expected[name] = file_hash(root, name)
    return expected


def _check_base(root, base_hash):
    if not isinstance(base_hash, (str, type(None))) or base_hash != file_hash(root, SETTINGS):
        raise RikerError('stale_base', 'settings changed since base hash', 409)


def _encode_settings(doc):
    return encode(doc, 'json')


def settings_preview(root, doc, base_hash):
    root = Path(root)
    _blocked(root)
    schemas = config.schema_hashes(root)
    current = config.load_settings(root)
    _check_base(root, base_hash)
    if not isinstance(doc, dict):
        raise RikerError('invalid_settings', 'settings document must be an object')
    proposed = copy.deepcopy(doc)
    if proposed.get('schema_version') != 1 or current.get('schema_version', 1) != 1:
        raise RikerError('invalid_settings', 'schema_version must be 1')
    if proposed.get('bindings') != current.get('bindings'):
        raise RikerError('bindings_locked', 'bindings change only through migration preview')
    editable = {'schema_version', 'revision', 'bindings', 'features', 'guard_limits'}
    extra = set(proposed) - editable
    if extra or set(current) - editable - set(proposed):
        raise RikerError('invalid_settings', 'only features and guard_limits may be edited')
    proposed['revision'] = int(current.get('revision', 0)) + 1
    config.check_settings(root, proposed)
    expected = _base_expected(root)
    expected.update(schemas)
    result = _journal.preview(root, {SETTINGS: _encode_settings(proposed)},
                              expected, 'settings')
    result['warnings'] = []
    result['valid'] = True
    return result


def _schema_name(name):
    if not isinstance(name, str) or not name or Path(name).name != name or name.startswith('.'):
        raise RikerError('invalid_schema', 'schema must be a known basename')
    return name


def _schema_hash(root, name):
    path = f'{SCHEMA_DIR}/{name}'
    try:
        if safe_path(root, path).is_file():
            return path, file_hash(root, path)
    except RikerError:
        pass
    return None, None


def _canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False)


def migration_preview(root, role, target_path, target_format, schema_name, base_hash):
    root = Path(root)
    _blocked(root)
    if role not in WORKING_ROLES:
        raise RikerError('unsupported_role', 'only working roles can be migrated')
    if target_format not in FORMATS:
        raise RikerError('invalid_format', 'unsupported target format')
    schema_name = _schema_name(schema_name)
    schemas = config.schema_hashes(root, (schema_name,))
    current = config.load_settings(root)
    _check_base(root, base_hash)
    old = config.binding(root, role, current)
    source, old_format, old_schema = old['path'], old['format'], old['schema']
    safe_path(root, target_path)
    data = config.load_record(root, role, current, True)
    proposed = copy.deepcopy(current)
    proposed.setdefault('bindings', {})[role] = {
        'path': target_path, 'format': target_format, 'schema': schema_name}
    proposed['revision'] = int(current.get('revision', 0)) + 1
    config.check_settings(root, proposed, on_disk=True)
    builtin = DEFAULT_BINDINGS[role]['schema']
    validate(root, data, builtin)
    validate(root, data, schema_name)
    expected = _base_expected(root)
    expected[source] = file_hash(root, source)
    expected.update(schemas)
    settings_bytes = _encode_settings(proposed)
    warnings = []
    moved = target_path != source
    if moved:
        if target_path.casefold() == source.casefold():
            raise RikerError('unsupported_rename', 'case-only rename is not supported', 409)
        target_file = safe_path(root, target_path)
        if target_file.exists() or file_hash(root, target_path) is not None:
            raise RikerError('target_exists', 'target path already exists', 409)
        body = encode(data, target_format)
        if _canonical(strict_load(body.decode('utf-8'), target_format)) != _canonical(data):
            raise RikerError('roundtrip_mismatch', 'converted data does not round-trip')
        expected[target_path] = None
        changes = {target_path: body, source: None, SETTINGS: settings_bytes}
        if old_format == 'yaml':
            warnings.append(YAML_WARNING)
    else:
        if target_format != old_format:
            raise RikerError('format_change_requires_move', 'format change requires new path')
        if schema_name == old_schema:
            raise RikerError('no_change', 'migration changes nothing')
        changes = {SETTINGS: settings_bytes}
    result = _journal.preview(root, changes, expected, 'migration')
    result['warnings'] = warnings
    result['valid'] = True
    return result
