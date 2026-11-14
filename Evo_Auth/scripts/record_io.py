# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Resolve and serialize a single JSON or YAML record without parallel copies."""

import json
import math
from pathlib import Path

import yaml


def resolve_record(path):
    path = Path(path)
    if path.suffix not in ('.yaml', '.json'):
        return path
    alternative = path.with_suffix('.json' if path.suffix == '.yaml' else '.yaml')
    if path.exists() and alternative.exists():
        raise ValueError(f'Ambiguous record format: both {path} and {alternative} exist')
    return alternative if alternative.exists() else path


def load_json(text):
    def unique(entries):
        result = {}
        for key, value in entries:
            if key in result:
                raise ValueError(f'Duplicate JSON key: {key!r}')
            result[key] = value
        return result

    def invalid_constant(value):
        raise ValueError(f'Non-finite JSON number: {value}')

    def finite_float(value):
        number = float(value)
        if not math.isfinite(number):
            invalid_constant(value)
        return number

    return json.loads(text, object_pairs_hook=unique, parse_constant=invalid_constant, parse_float=finite_float)


def dump_record(path, data, header=''):
    if Path(path).suffix == '.json':
        return json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + '\n'
    return header + yaml.safe_dump(data, sort_keys=False, width=100)
