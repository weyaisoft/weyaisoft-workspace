#!/usr/bin/env python3
"""Change the PRD records through one command that validates before it writes; see PRD/README.md.

Usage: <validation-python> scripts/records.py [--root PATH] COMMAND ...

Planning items (PRD/brainstorm, prd, architecture, implementation):
  add PREFIX|ID --kind K --title T --description D --why W [--status S] [--link ID RELATION NOTE]...
      [--source REF DATE]... [--step TEXT]... [--mockup]
  set ID --why W [--title T] [--description D] [--append TEXT] [--replace OLD NEW] [--status S] [--kind K]
      [--step TEXT]...
  link ID TARGET RELATION --note NOTE --why W        unlink ID TARGET [RELATION] --why W
  review ID [TARGET...] --note NOTE                  (no TARGET: every link behind its target's revision)
  evidence ID --path P --check C --why W             source ID --ref R [--checked DATE] --why W
  mockup REQ-ID --state pending|approved|rejected [--date D] [--note N] --why W
  document NAME [--status S] [--title T]
Decisions, pitfalls and the adoption record:
  decision --text T --why W --file F... [--date D]   pitfall --text T --fix X --file F... [--date D]
  put RECORD PATH VALUE    append RECORD PATH VALUE    remove RECORD PATH
      (RECORD decisions, pitfalls or adoption; PATH dotted, list positions as numbers: checks.0.result;
       VALUE is JSON, or plain text for a string)

The command keeps revisions, history, origin_ids and document revisions in step itself. Every record is then
checked as validate_records.py checks it; a change that would fail is refused with the reason and nothing is
written, so no separate validator run is needed. Which files are records comes from the schemas'
x-fleet-records lists. Exit 0 written, 1 refused, 2 usage.
"""
from __future__ import annotations

import argparse
import copy
import datetime
import json
import os
from pathlib import Path
import re
import sys
import tempfile

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import SchemaError

import validate_planning
import validate_records
from record_io import dump_record, resolve_record

PLANNING_SCHEMA = 'planning.schema.json'
GENERIC = ('decisions', 'pitfalls', 'adoption')


class Refused(Exception):
    """The change cannot be made; nothing was written."""


def record_files(root):
    """{record name without extension: schema file name}, read from the schemas' x-fleet-records lists."""
    found = {}
    for schema in sorted((Path(root) / 'templates/schemas').glob('*.schema.json')):
        for name in json.loads(schema.read_text(encoding='utf-8')).get('x-fleet-records') or []:
            found[name] = schema.name
    return found


def today():
    return datetime.date.today().isoformat()


class Records:
    """The records of one repository, loaded on first use and written back together."""

    def __init__(self, root):
        self.root = Path(root).resolve()
        self.files = record_files(self.root)
        if not self.files:
            raise Refused(f'No record schemas with x-fleet-records under {self.root / "templates/schemas"}')
        self.loaded = {}  # name -> [path, data, original, header, crlf]
        self.prefixes = {}
        for path, (_, prefixes) in validate_planning.DOCUMENTS.items():
            for prefix in prefixes:
                self.prefixes[prefix] = path.rsplit('.', 1)[0]

    def name(self, text):
        """The record name for what the user typed: prd, PRD/prd, decisions, adoption ..."""
        text = text.replace('\\', '/')
        text = text.rsplit('.', 1)[0] if text.endswith(('.json', '.yaml', '.yml')) else text
        for name in self.files:
            if text in (name, name.rsplit('/', 1)[-1]):
                return name
        raise Refused(f'{text} is not a record; records are: ' + ', '.join(sorted(self.files)))

    def load(self, name):
        if name not in self.loaded:
            path = resolve_record(self.root / (name + '.yaml'))
            if not path.is_file():
                raise Refused(f'{path.relative_to(self.root).as_posix()} does not exist')
            raw = path.read_bytes()
            text = raw.decode('utf-8')
            data = validate_planning.load_yaml(text, str(path))
            header = ''
            if path.suffix != '.json':
                lines = text.replace('\r\n', '\n').split('\n')
                for line in lines:
                    if not line.startswith('#'):
                        break
                    header += line + '\n'
            self.loaded[name] = [path, data, copy.deepcopy(data), header, b'\r\n' in raw]
        return self.loaded[name][1]

    def planning(self):
        return {name: self.load(name) for name, schema in self.files.items() if schema == PLANNING_SCHEMA}

    def items(self):
        return {item['id']: item for doc in self.planning().values() for item in doc['items']}

    def item(self, identity):
        item = self.items().get(identity)
        if item is None:
            raise Refused(f'No planning item {identity}')
        return item

    def document_of(self, identity):
        prefix = identity.split('-', 1)[0]
        if prefix not in self.prefixes:
            raise Refused(f'{identity}: the prefix must be one of ' + ', '.join(sorted(self.prefixes)))
        return self.load(self.prefixes[prefix])

    def changed(self):
        return {name: entry for name, entry in self.loaded.items() if entry[1] != entry[2]}

    def write(self):
        for name, (path, data, _, header, crlf) in self.changed().items():
            text = dump_record(path, data, header)
            if crlf:
                text = text.replace('\n', '\r\n')
            handle, temporary = tempfile.mkstemp(dir=path.parent, prefix='.' + path.name + '.')
            try:
                with os.fdopen(handle, 'wb') as stream:
                    stream.write(text.encode('utf-8'))
                os.chmod(temporary, path.stat().st_mode)  # A temporary file starts private; keep the record's mode.
                os.replace(temporary, path)
            except BaseException:
                Path(temporary).unlink(missing_ok=True)
                raise


# --------------------------------------------------------------------------------------------------
# Planning items
# --------------------------------------------------------------------------------------------------

def bump(item, why, bumped):
    """One new revision and history entry per item per command."""
    if item['id'] in bumped:
        return
    item['revision'] += 1
    item['history'].append({'revision': item['revision'], 'summary': why})
    bumped.add(item['id'])


def link_entry(records, target, relation, note):
    if relation not in validate_planning.RELATIONS:
        raise Refused(f'{relation} is not a relation; use one of ' + ', '.join(validate_planning.RELATIONS))
    return {'id': target, 'relation': relation, 'reviewed_revision': records.item(target)['revision'],
            'review_note': note}


def follow_origins(records, why, bumped, fresh):
    """Set every item's origin_ids to the brainstorm items its links reach; an item whose origins change gets a
    revision (a new item's start at revision 1)."""
    items = records.items()
    reached = {}

    def origins(identity, path=()):
        if identity in reached:
            return reached[identity]
        if identity in path or identity not in items:
            return set()
        found = {identity} if identity.startswith('BRN-') else set()
        for link in items[identity]['links']:
            if link['relation'] != 'supersedes':
                found |= origins(link['id'], path + (identity,))
        reached[identity] = found
        return found

    for identity, item in items.items():
        wanted = origins(identity)
        if wanted and set(item['origin_ids']) != wanted:
            item['origin_ids'] = sorted(wanted)
            if identity not in fresh:
                bump(item, f'Origins follow the links: {why}', bumped)


def next_id(records, prefix):
    numbers = [identity.split('-', 1)[1] for identity in records.items() if identity.startswith(prefix + '-')]
    width = max([4] + [len(number) for number in numbers])
    return f'{prefix}-{max([0] + [int(number) for number in numbers]) + 1:0{width}d}'


def cmd_add(records, args, bumped, fresh):
    target = args.id
    identity = target if '-' in target else next_id(records, target)
    document = records.document_of(identity)
    if identity in records.items():
        raise Refused(f'{identity} already exists; change it with set')
    item = {'id': identity, 'revision': 1, 'kind': args.kind, 'title': args.title, 'description': args.description,
            'status': args.status, 'origin_ids': [identity] if identity.startswith('BRN-') else [],
            'links': [link_entry(records, *triple) for triple in args.link or []],
            'history': [{'revision': 1, 'summary': args.why}], 'evidence': []}
    if args.source:
        item['sources'] = [{'ref': ref, 'checked': checked} for ref, checked in args.source]
    if args.step:
        item['steps'] = list(args.step)
    if args.mockup:
        item['mockup'] = {'path': f'PRD/mockups/{identity}.html', 'approval': {'state': 'pending'}}
    document['items'].append(item)
    fresh.add(identity)
    return f'Added {identity}'


def cmd_set(records, args, bumped, fresh):
    item = records.item(args.id)
    before = copy.deepcopy(item)
    for field in ('title', 'description', 'status', 'kind'):
        if getattr(args, field) is not None:
            item[field] = getattr(args, field)
    if args.replace:
        old, new = args.replace
        count = item['description'].count(old)
        if count != 1:
            raise Refused(f'{args.id}: the text to replace is in the description {count} times, not once')
        item['description'] = item['description'].replace(old, new)
    if args.append:
        item['description'] = item['description'].rstrip() + ' ' + args.append.strip()
    if args.step:
        item['steps'] = list(args.step)
    if item == before:
        raise Refused(f'{args.id}: nothing to change')
    bump(item, args.why, bumped)
    return f'Changed {args.id}'


def cmd_link(records, args, bumped, fresh):
    item = records.item(args.id)
    if any(link['id'] == args.target and link['relation'] == args.relation for link in item['links']):
        raise Refused(f'{args.id} already has a {args.relation} link to {args.target}; refresh it with review')
    item['links'].append(link_entry(records, args.target, args.relation, args.note))
    bump(item, args.why, bumped)
    return f'Linked {args.id} {args.relation} {args.target}'


def cmd_unlink(records, args, bumped, fresh):
    item = records.item(args.id)
    matching = [link for link in item['links'] if link['id'] == args.target and
                (args.relation is None or link['relation'] == args.relation)]
    if not matching:
        raise Refused(f'{args.id} has no link to {args.target}' + (f' ({args.relation})' if args.relation else ''))
    if len(matching) > 1:
        raise Refused(f'{args.id} links to {args.target} more than once; name the relation')
    item['links'].remove(matching[0])
    bump(item, args.why, bumped)
    return f'Unlinked {args.id} from {args.target}'


def cmd_review(records, args, bumped, fresh):
    item = records.item(args.id)
    items = records.items()
    targets = set(args.targets)
    unknown = targets - {link['id'] for link in item['links']}
    if unknown:
        raise Refused(f'{args.id} has no link to ' + ', '.join(sorted(unknown)))
    changed = []
    for link in item['links']:
        current = items[link['id']]['revision'] if link['id'] in items else link['reviewed_revision']
        if link['id'] in targets or (not targets and link['reviewed_revision'] != current):
            link['reviewed_revision'], link['review_note'] = current, args.note
            changed.append(link['id'])
    if not changed:
        raise Refused(f'{args.id}: every link already reviews its target\'s current revision')
    # Acknowledging an upstream review does not change this item's contract, so it keeps its revision.
    return f'Reviewed {", ".join(changed)} from {args.id}'


def cmd_evidence(records, args, bumped, fresh):
    item = records.item(args.id)
    item['evidence'].append({'path': args.path.replace('\\', '/'), 'check': args.check, 'result': 'pass'})
    bump(item, args.why, bumped)
    return f'Evidence added to {args.id}'


def cmd_source(records, args, bumped, fresh):
    item = records.item(args.id)
    item.setdefault('sources', []).append({'ref': args.ref, 'checked': args.checked or today()})
    bump(item, args.why, bumped)
    return f'Source added to {args.id}'


def cmd_mockup(records, args, bumped, fresh):
    item = records.item(args.id)
    approval = {'state': args.state}
    if args.date or args.state != 'pending':
        approval['date'] = args.date or today()
    if args.note:
        approval['note'] = args.note
    item['mockup'] = {'path': f'PRD/mockups/{args.id}.html', 'approval': approval}
    bump(item, args.why, bumped)
    return f'Mockup of {args.id} is {args.state}'


def cmd_document(records, args, bumped, fresh):
    name = records.name(args.name)
    if records.files[name] != PLANNING_SCHEMA:
        raise Refused(f'{name} is not a planning document; use put')
    document = records.load(name)
    if args.status is None and args.title is None:
        raise Refused('Give --status or --title')
    for field in ('status', 'title'):
        if getattr(args, field) is not None:
            document[field] = getattr(args, field)
    return f'Changed document {name}'


# --------------------------------------------------------------------------------------------------
# Decisions, pitfalls and adoption
# --------------------------------------------------------------------------------------------------

def generic(records, text):
    name = records.name(text)
    if records.files[name] == PLANNING_SCHEMA:
        raise Refused(f'{name} is a planning document: change its items with add, set, link, unlink, review, '
                      'evidence, source or mockup, and the document with document, so revisions and history stay right')
    return name, records.load(name)


def walk(data, path):
    """(container, key) for a dotted path; list positions are numbers."""
    parts = [part for part in path.split('.') if part != '']
    if not parts:
        raise Refused('Give a path inside the record, such as status or checks.0.result')
    node = data
    for index, part in enumerate(parts):
        key = int(part) if isinstance(node, list) and part.lstrip('-').isdigit() else part
        if index == len(parts) - 1:
            return node, key
        try:
            node = node[key]
        except (KeyError, IndexError, TypeError):
            raise Refused(f'{path}: {".".join(parts[:index + 1])} does not exist') from None
    raise AssertionError


def value(text):
    try:
        return json.loads(text)
    except ValueError:
        return text


def cmd_put(records, args, bumped, fresh):
    name, data = generic(records, args.record)
    container, key = walk(data, args.path)
    try:
        container[key] = value(args.value)
    except (IndexError, TypeError):
        raise Refused(f'{args.path} cannot be set') from None
    return f'Set {name} {args.path}'


def cmd_append(records, args, bumped, fresh):
    name, data = generic(records, args.record)
    container, key = walk(data, args.path)
    try:
        target = container[key]
    except (KeyError, IndexError, TypeError):
        raise Refused(f'{args.path} does not exist') from None
    if not isinstance(target, list):
        raise Refused(f'{args.path} is not a list')
    target.append(value(args.value))
    return f'Appended to {name} {args.path}'


def cmd_remove(records, args, bumped, fresh):
    name, data = generic(records, args.record)
    container, key = walk(data, args.path)
    try:
        del container[key]
    except (KeyError, IndexError, TypeError):
        raise Refused(f'{args.path} does not exist') from None
    return f'Removed {name} {args.path}'


def cmd_decision(records, args, bumped, fresh):
    _, data = generic(records, 'decisions')
    data['decisions'].append({'date': args.date or today(), 'text': args.text, 'why': args.why,
                              'files': [path.replace('\\', '/') for path in args.file]})
    return 'Decision added'


def cmd_pitfall(records, args, bumped, fresh):
    _, data = generic(records, 'pitfalls')
    data['pitfalls'].append({'date': args.date or today(), 'text': args.text, 'fix': args.fix,
                             'files': [path.replace('\\', '/') for path in args.file]})
    return 'Pitfall added'


# --------------------------------------------------------------------------------------------------
# Validate, then write
# --------------------------------------------------------------------------------------------------

def failure(root, pending):
    """The validators' reason the records fail with `pending` in place of the files on disk, or None."""
    validate_planning.PENDING.clear()
    validate_planning.PENDING.update(pending)
    try:
        validate_records.validate(root)
        return None
    except (validate_planning.RecordError, ValueError, OSError, RecursionError, SchemaError) as exc:
        return str(exc)
    finally:
        validate_planning.PENDING.clear()


def schema_errors(root, schema_name, data):
    schema = json.loads((Path(root) / 'templates/schemas' / schema_name).read_text(encoding='utf-8'))
    return {('.'.join(map(str, error.absolute_path)), error.message)
            for error in Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(data)}


def stale_reviews(records, changed_ids):
    items = records.items()
    return [(identity, link['id']) for identity, item in items.items() if item['status'] != 'retired'
            for link in item['links'] if link['id'] in changed_ids and link['id'] in items
            and link['reviewed_revision'] != items[link['id']]['revision']]


def apply(root, args):
    records = Records(root)
    bumped, fresh = set(), set()
    message = COMMANDS[args.command](records, args, bumped, fresh)
    if args.command in PLANNING_COMMANDS:
        follow_origins(records, getattr(args, 'why', None) or getattr(args, 'note', None) or 'document change',
                       bumped, fresh)
        for name, (_, data, original, _, _) in records.changed().items():
            if records.files[name] == PLANNING_SCHEMA:
                data['revision'] = original['revision'] + 1
    changed = records.changed()
    if not changed:
        raise Refused('Nothing to change')
    pending = {entry[0].resolve(): entry[1] for entry in changed.values()}
    after = failure(records.root, pending)
    if after:
        before = failure(records.root, {})
        if before is None:
            raise Refused(after)
        # The records already failed: write unless this change adds a schema error of its own.
        for name, (_, data, original, _, _) in changed.items():
            added = schema_errors(records.root, records.files[name], data) - \
                schema_errors(records.root, records.files[name], original)
            if added:
                location, text = sorted(added)[0]
                raise Refused(f'{name}:{location or "<root>"}: {text}')
    records.write()
    lines = [message + '. Wrote ' + ', '.join(entry[0].relative_to(records.root).as_posix()
                                               for entry in changed.values()) + '.']
    if bumped:
        items = records.items()
        lines.append('Revisions: ' + ', '.join(f'{identity} {items[identity]["revision"]}' for identity in sorted(bumped)))
    stale = stale_reviews(records, bumped)
    if stale:
        lines.append('These links now review an older revision; check each and refresh it with review: ' +
                     ', '.join(f'{owner} -> {target}' for owner, target in stale))
    if after:
        lines.append(f'The records already failed before this change, and still do: {after}')
    return '\n'.join(lines)


PLANNING_COMMANDS = ('add', 'set', 'link', 'unlink', 'review', 'evidence', 'source', 'mockup', 'document')
COMMANDS = {name: globals()['cmd_' + name] for name in PLANNING_COMMANDS + (
    'decision', 'pitfall', 'put', 'append', 'remove')}
STATUSES = ('draft', 'accepted', 'implemented', 'verified', 'retired')


def parser():
    top = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    top.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    sub = top.add_subparsers(dest='command', required=True)

    def command(name, help_text):
        return sub.add_parser(name, help=help_text, description=help_text)

    add = command('add', 'Add a planning item; PREFIX (BRN, REQ, ARC, IMP, TST) takes the next free number.')
    add.add_argument('id', metavar='PREFIX|ID')
    add.add_argument('--kind', required=True)
    add.add_argument('--title', required=True)
    add.add_argument('--description', required=True)
    add.add_argument('--status', choices=STATUSES, default='draft')
    add.add_argument('--link', nargs=3, action='append', metavar=('ID', 'RELATION', 'NOTE'))
    add.add_argument('--source', nargs=2, action='append', metavar=('REF', 'DATE'))
    add.add_argument('--step', action='append')
    add.add_argument('--mockup', action='store_true', help='The requirement has PRD/mockups/<ID>.html, pending approval.')
    add.add_argument('--why', required=True, help='The first history entry.')

    change = command('set', 'Change an item\'s title, description, status, kind or steps (a new revision).')
    change.add_argument('id', metavar='ID')
    change.add_argument('--title')
    change.add_argument('--description')
    change.add_argument('--append', metavar='TEXT', help='Add a sentence to the end of the description.')
    change.add_argument('--replace', nargs=2, metavar=('OLD', 'NEW'), help='Replace text found once in the description.')
    change.add_argument('--status', choices=STATUSES)
    change.add_argument('--kind')
    change.add_argument('--step', action='append', help='The steps of a user_check, in order (replaces them).')
    change.add_argument('--why', required=True)

    link = command('link', 'Add a link to an upstream item (a new revision).')
    link.add_argument('id', metavar='ID')
    link.add_argument('target', metavar='TARGET')
    link.add_argument('relation', metavar='RELATION')
    link.add_argument('--note', required=True, help='The review note.')
    link.add_argument('--why', required=True)

    unlink = command('unlink', 'Remove a link (a new revision).')
    unlink.add_argument('id', metavar='ID')
    unlink.add_argument('target', metavar='TARGET')
    unlink.add_argument('relation', metavar='RELATION', nargs='?')
    unlink.add_argument('--why', required=True)

    review = command('review', 'Record that links were reviewed against their targets\' current revisions.')
    review.add_argument('id', metavar='ID')
    review.add_argument('targets', metavar='TARGET', nargs='*')
    review.add_argument('--note', required=True)

    evidence = command('evidence', 'Add passing evidence (a file kept in Git) to an item.')
    evidence.add_argument('id', metavar='ID')
    evidence.add_argument('--path', required=True)
    evidence.add_argument('--check', required=True, help='The passing check that was performed.')
    evidence.add_argument('--why', required=True)

    source = command('source', 'Add a source to a research finding.')
    source.add_argument('id', metavar='ID')
    source.add_argument('--ref', required=True)
    source.add_argument('--checked', help='Date checked (default today).')
    source.add_argument('--why', required=True)

    mockup = command('mockup', 'Set a requirement\'s mockup approval.')
    mockup.add_argument('id', metavar='REQ-ID')
    mockup.add_argument('--state', required=True, choices=('pending', 'approved', 'rejected'))
    mockup.add_argument('--date')
    mockup.add_argument('--note')
    mockup.add_argument('--why', required=True)

    document = command('document', 'Change a planning document\'s status or title.')
    document.add_argument('name', metavar='NAME')
    document.add_argument('--status', choices=('draft', 'accepted', 'retired'))
    document.add_argument('--title')

    decision = command('decision', 'Add a decision.')
    decision.add_argument('--text', required=True)
    decision.add_argument('--why', required=True)
    decision.add_argument('--file', action='append', required=True)
    decision.add_argument('--date')

    pitfall = command('pitfall', 'Add a pitfall.')
    pitfall.add_argument('--text', required=True)
    pitfall.add_argument('--fix', required=True)
    pitfall.add_argument('--file', action='append', required=True)
    pitfall.add_argument('--date')

    for name, help_text in (('put', 'Set a value in the decisions, pitfalls or adoption record.'),
                            ('append', 'Append a value to a list in the decisions, pitfalls or adoption record.'),
                            ('remove', 'Remove a value from the decisions, pitfalls or adoption record.')):
        generic_parser = command(name, help_text)
        generic_parser.add_argument('record', metavar='RECORD')
        generic_parser.add_argument('path', metavar='PATH')
        if name != 'remove':
            generic_parser.add_argument('value', metavar='VALUE')
    return top


PLACEHOLDER = re.compile(r'^\s*<[^<>]*>\s*$')  # A value still as the hook printed it: --why '<why>', --check '<check>'.


def main(argv=None):
    args = parser().parse_args(argv)
    words = [word for given in vars(args).values() for word in (given if isinstance(given, list) else [given])]
    unfilled = [part for word in words for part in (word if isinstance(word, list) else [word])
                if isinstance(part, str) and PLACEHOLDER.match(part)]
    if unfilled:
        print('Refused, nothing written: replace the placeholder %s with the real value.' % unfilled[0], file=sys.stderr)
        return 1
    try:
        print(apply(args.root, args))
    except Refused as exc:
        print(f'Refused, nothing written: {exc}', file=sys.stderr)
        return 1
    except (validate_planning.RecordError, OSError, ValueError) as exc:
        print(f'Refused, nothing written: {exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
