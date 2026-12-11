#!/usr/bin/env python3
"""Validate the decisions, pitfalls, adoption and planning records against the accompanying JSON Schemas.

Usage: <validation-python> scripts/validate_records.py [--root PATH] [--ready]
Read-only. Planning records are checked by validate_planning.py with stale upstream
reviews allowed. --ready additionally requires a verified adoption, unless the record
says none was needed (status not_needed: Fleet set the project up new). No command from a
record is executed. Progress, history and the last session are derived from Git and
GitHub (scripts/session_brief.py), so they have no record here.
"""
import argparse
from pathlib import Path
import sys

from jsonschema import Draft202012Validator, FormatChecker
from validate_planning import RecordError, read_yaml, require, validate as validate_planning
import json

RECORDS = {'decisions.yaml': 'decisions', 'pitfalls.yaml': 'pitfalls', 'PRD/adoption.yaml': 'adoption'}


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
            raise RecordError(f'{filename}:{location}: {error.message}')
        records[filename] = data
    adoption = records['PRD/adoption.yaml']
    if adoption['status'] == 'verified' or (ready and adoption['status'] != 'not_needed'):
        require(adoption['status'] == 'verified', 'Adoption is not verified')
        require(not adoption['unresolved_conflicts'], 'Verified adoption has unresolved conflicts')
        require(bool(adoption['checks']) and all(check['result'] == 'pass' for check in adoption['checks']),
                'Verified adoption needs passing checks, not failed or not-run checks')
        required = {'records', 'regression', 'rule_consolidation'}
        require(required <= {check['name'] for check in adoption['checks']}, 'Verified adoption is missing required checks')
        require(bool(adoption['source']) and bool(adoption['version']), 'Verified adoption needs source and version')
    validate_planning(root, strict=False)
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
    print(f'Decisions, pitfalls, adoption and planning records passed ({len(records)} working records).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
