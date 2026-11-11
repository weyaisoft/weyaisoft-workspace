#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Validate tracking and adoption records against the accompanying JSON Schemas.

Usage: <validation-python> scripts/validate_records.py [--root PATH] [--ready]
Read-only. --ready additionally requires completed adoption and observed project
bindings. No command from a record is executed.
"""
import argparse
from pathlib import Path
import sys

from jsonschema import Draft202012Validator, FormatChecker
from validate_traceability import TraceError, read_yaml, require
import json

RECORDS = {'memory.yaml': 'memory', 'decisions.yaml': 'decisions', 'patterns.yaml': 'patterns',
           'changelog.yaml': 'changelog', 'PRD/adoption.yaml': 'adoption'}


def validate(root, ready=False):
    root = Path(root).resolve()
    records = {}
    for filename, schema_name in RECORDS.items():
        data = read_yaml(root / filename)
        schema = json.loads((root / f'templates/schemas/{schema_name}.schema.json').read_text(encoding='utf-8'))
        Draft202012Validator.check_schema(schema)
        error = next(Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(data), None)
        if error:
            location = '.'.join(map(str, error.absolute_path)) or '<root>'
            raise TraceError(f'{filename}:{location}: {error.message}')
        records[filename] = data
        for section in ('active_tasks', 'open_questions', 'decisions', 'patterns'):
            if section in data:
                ids = [entry['id'] for entry in data[section]]
                require(len(ids) == len(set(ids)), f'{filename}: duplicate {section} IDs')
    adoption = records['PRD/adoption.yaml']
    if adoption['status'] == 'verified' or ready:
        require(adoption['status'] == 'verified', 'Adoption is not verified')
        require(not adoption['unresolved_conflicts'], 'Verified adoption has unresolved conflicts')
        require(bool(adoption['checks']) and all(check['result'] == 'pass' for check in adoption['checks']),
                'Verified adoption needs passing checks, not failed or not-run checks')
        required = {'records', 'traceability', 'regression', 'rule_consolidation'}
        require(required <= {check['name'] for check in adoption['checks']}, 'Verified adoption is missing required checks')
        project = records['memory.yaml']['project']
        require(bool(project['name']) and bool(project['validation_python']) and bool(project['repository']['default_branch']),
                'Verified adoption needs project name, validation interpreter and default branch')
        require(bool(adoption['source']) and bool(adoption['version']), 'Verified adoption needs source and version')
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--ready', action='store_true')
    args = parser.parse_args()
    try:
        records = validate(args.root, args.ready)
    except (OSError, ValueError) as exc:
        print(f'Record validation failed: {exc}', file=sys.stderr)
        return 1
    print(f'Tracking and adoption schemas passed ({len(records)} records).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
