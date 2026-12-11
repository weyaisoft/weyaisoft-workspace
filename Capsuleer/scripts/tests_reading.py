#!/usr/bin/env python3
"""List every test file that reads the files you change.

Usage: python -B scripts/tests_reading.py [--why] [--root DIR] PATH [PATH ...]
       python -B scripts/tests_reading.py [--why] --since REF
PATH is a file path from the repo root. --since REF takes the files the working tree changes from where the branch
left REF (a branch, tag or commit), untracked files included: `--since origin/main` is "what my branch changes". One test file is
printed per line; --why adds how each reads it. A path that is itself a test file lists itself.

A test reads a file when it, or a local module it imports (followed through import, require, new URL and
import.meta.glob), does one of these:
  imports    imports the file (for a source file this is direct imports only; vitest --findRelatedTests follows
             source files further)
  names      writes the file's path (two or more segments, from the right, as in `examples/valid/x.json`) or its
             file name in a string, comment or include_str!, which covers readFile, fetch and Rust reads
  folder     writes a folder holding it (`packages/cas/frame`, `packages/cas/frame/*.json`)
  glob       writes a glob that matches it (import.meta.glob)
Test files are: *.test.{ts,tsx,js,mjs,cjs} (vitest and node tests), Rust files under tests/ or holding #[test],
and scripts/tests/test_*.py. Not found: a path built from pieces at run time (`join(dir, name)`), and a read through
a generated file (cas-image.json is built from packages/cas/frame; check both). Read-only; no dependencies.
"""
import argparse
import fnmatch
from pathlib import Path, PurePosixPath
import posixpath
import re
import subprocess
import sys

SKIP = {'node_modules', 'target', 'temp', 'archive', 'vendor', 'dist', '.git', '.fleet', '__pycache__', 'screenshots'}
CODE = {'.ts', '.tsx', '.js', '.mjs', '.cjs', '.rs', '.py'}
JS = {'.ts', '.tsx', '.js', '.mjs', '.cjs'}
TEST_JS = re.compile(r'\.test\.[cm]?[jt]sx?$')
RUST_TEST = re.compile(r'#\[(?:cfg\(test\)|test)\]')
SPECIFIER = re.compile(r'''(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bnew URL\s*\(\s*)(['"`])(\.{1,2}/[^'"`\n]+)\1''')
LITERAL = re.compile(r'''(['"`])([^'"`\n]{2,300}?)\1''')
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
# A file under the folder is built into the image (packages/cas/emit.mjs emits app/cas-image.json from every frame
# file), so a test that reads the image reads the change.
BUILT_INTO = (('packages/cas/frame/', 'app/cas-image.json'),)


def files(root):
    """Every file under root as a posix path, leaving out the folders that hold builds, caches and other copies."""
    out = []
    stack = [Path(root)]
    while stack:
        for entry in sorted(stack.pop().iterdir()):
            if entry.name in SKIP:
                continue
            if entry.is_symlink():
                continue
            if entry.is_dir():
                stack.append(entry)
            elif entry.is_file():
                out.append(entry.relative_to(root).as_posix())
    return sorted(out)


# A block comment counts only at the start of a line, so the `/**/` and `/*` inside a glob string are left alone.
COMMENT = re.compile(r'^[ \t]*(?://|#(?!\[)).*$|^[ \t]*/\*(?s:.*?)\*/', re.M)


def read(root, path, cache):
    """A file's text with full-line comments and block comments removed: a comment that names a file reads nothing."""
    if path not in cache:
        try:
            text = (Path(root) / path).read_text(encoding='utf-8', errors='replace')
        except OSError:
            text = ''
        cache[path] = COMMENT.sub('', text) if PurePosixPath(path).suffix in CODE else text
    return cache[path]


def is_test(path, text):
    name = PurePosixPath(path).name
    if TEST_JS.search(name):
        return True
    if path.endswith('.rs'):
        return bool(re.fullmatch(r'crates/[^/]+/tests/[^/]+\.rs', path) or RUST_TEST.search(text))
    return path.endswith('.py') and name.startswith('test_') and 'tests/' in path


def local_imports(path, text, known):
    """The files in the repo this file imports, by the specifiers that start with ./ or ../."""
    found = set()
    here = posixpath.dirname(path)
    for match in SPECIFIER.finditer(text):
        base = posixpath.normpath(posixpath.join(here, match.group(2)))
        stem = re.sub(r'\.[cm]?jsx?$', '', base)
        for candidate in (base, *(f'{stem}{ext}' for ext in ('.ts', '.tsx', '.mjs', '.js')),
                          *(f'{base}{ext}' for ext in ('.ts', '.tsx', '.mjs', '.js', '.json')),
                          *(f'{base}/index{ext}' for ext in ('.ts', '.tsx', '.js'))):
            if candidate in known:
                found.add(candidate)
                break
    if path.endswith('.rs'):
        for name in re.findall(r'^\s*(?:pub\s+)?mod\s+(\w+)\s*;', text, re.M):
            for candidate in (f'{here}/{name}.rs', f'{here}/{name}/mod.rs'):
                if candidate in known:
                    found.add(candidate)
    if path.endswith('.py'):
        for name in re.findall(r'^\s*(?:from|import)\s+(\w+)', text, re.M):
            for candidate in (f'{here}/{name}.py', f'scripts/{name}.py'):
                if candidate in known:
                    found.add(candidate)
    return found


def tail_forms(path, minimum):
    """The path's tails of at least `minimum` segments, longest first: a/b/c.json gives a/b/c.json and b/c.json."""
    parts = path.split('/')
    return ['/'.join(parts[i:]) for i in range(len(parts)) if len(parts) - i >= minimum]


def pattern(text):
    return re.compile(r'(?<![\w.\-])' + re.escape(text) + r'(?![\w\-])')


def glob_regex(glob):
    out, i = '', 0
    while i < len(glob):
        if glob.startswith('**/', i):
            out, i = out + '(?:.*/)?', i + 3
        elif glob.startswith('**', i):
            out, i = out + '.*', i + 2
        elif glob[i] == '*':
            out, i = out + '[^/]*', i + 1
        elif glob[i] == '?':
            out, i = out + '[^/]', i + 1
        else:
            out, i = out + re.escape(glob[i]), i + 1
    return re.compile(out + r'\Z')


class Reader:
    """How one file's text refers to the changed paths."""

    def __init__(self, changed):
        self.changed = changed
        self.memo = {}
        self.names = {}
        self.folders = {}
        for path in changed:
            code = PurePosixPath(path).suffix in CODE
            # A source file is named by its path; its bare name (forms.tsx) is too common to count without one.
            for form in tail_forms(path, 2 if code else 1):
                self.names.setdefault(form, []).append(path)
            folder = posixpath.dirname(path)
            while '/' in folder:
                for form in tail_forms(folder, 2):
                    self.folders.setdefault(form, []).append(path)
                folder = posixpath.dirname(folder)
        self.name_patterns = {form: pattern(form) for form in self.names}
        self.folder_patterns = {form: re.compile(r'(?<![\w.\-])' + re.escape(form) + r'/?(?:\*[^\'"`\s]*)?(?=[\'"`])')
                                for form in self.folders}

    def hits(self, path, text):
        """{changed path: reason} for the references in this file's text."""
        if path not in self.memo:
            self.memo[path] = self.find(path, text)
        return self.memo[path]

    def find(self, path, text):
        out = {}
        for form, rx in self.name_patterns.items():
            if form in text and rx.search(text):
                for changed in self.names[form]:
                    out.setdefault(changed, f'names {form}')
        for form, rx in self.folder_patterns.items():
            if form in text and rx.search(text):
                for changed in self.folders[form]:
                    out.setdefault(changed, f'folder {form}')
        if '*' in text:
            here = posixpath.dirname(path)
            for match in LITERAL.finditer(text):
                literal = match.group(2)
                # A glob needs a folder before its first star (`../x/*.json`); `**/*` alone names nothing.
                if '*' not in literal or '/' not in literal.split('*', 1)[0].strip('./'):
                    continue
                for base in {posixpath.normpath(posixpath.join(here, literal)), posixpath.normpath(literal)}:
                    rx = glob_regex(base)
                    for changed in self.changed:
                        if rx.match(changed):
                            out.setdefault(changed, f'glob {literal}')
        return out


def tests_reading(root, changed):
    """{test file: {changed path: how}} for the changed paths (posix, from the repo root)."""
    changed = sorted(set(changed))
    derived = {path: image for path in changed for folder, image in BUILT_INTO if path.startswith(folder)}
    built = {}
    for path, image in derived.items():
        for test, how in (tests_reading(root, [image]) if image not in changed else {}).items():
            built.setdefault(test, {})[path] = f'built into {image}, which it reads: {how[image]}'
    result = reads(root, changed)
    for test, how in built.items():
        result.setdefault(test, {}).update({path: text for path, text in how.items() if path not in result[test]})
    return result


def reads(root, changed):
    known = set(files(root))
    cache = {}
    reader = Reader(changed)
    result = {}
    graph = {}
    for path in sorted(known):
        if PurePosixPath(path).suffix not in CODE:
            continue
        text = read(root, path, cache)
        graph[path] = local_imports(path, text, known)
    tests = [path for path in graph if is_test(path, read(root, path, cache))]
    for test in tests:
        reached, queue = {test: None}, [test]
        while queue:
            current = queue.pop()
            for imported in graph.get(current, ()):
                if imported not in reached:
                    reached[imported] = current
                    queue.append(imported)
        how = {}
        if test in changed:
            how[test] = 'is itself a test'
        for current, via in reached.items():
            direct = via is None
            # An imported data file that merely lists other files' names (matrix/report.json) reads none of them.
            for target, reason in ({} if PurePosixPath(current).suffix not in CODE
                                   else reader.hits(current, read(root, current, cache))).items():
                # A source file named in a module the test imports is not read by the test; a data file is.
                if target != current and (direct or PurePosixPath(target).suffix not in CODE):
                    how.setdefault(target, reason if direct else f'{reason}, in {current} (imported)')
            for imported in graph.get(current, ()):
                if imported in changed:
                    is_code = PurePosixPath(imported).suffix in CODE
                    if direct or not is_code:
                        how.setdefault(imported, 'imports' if direct else f'imports, in {current} (imported)')
        # A data file reached through an import (import x from './x.json') counts for the files it was reached by.
        for current, via in reached.items():
            if current in changed and PurePosixPath(current).suffix not in CODE and current not in how:
                how[current] = f'imports, in {via}'
        if how:
            result[test] = how
    return result


def changed_since(root, ref):
    def git(*args):
        done = subprocess.run(['git', *args], cwd=root, capture_output=True, text=True, encoding='utf-8',
                              creationflags=HIDDEN)
        if done.returncode:
            raise SystemExit(f'git {" ".join(args)}: {done.stderr.strip()}')
        return done.stdout.splitlines()
    # From where the branch left ref, so files only ref changed since then are not listed.
    base = git('merge-base', ref, 'HEAD')[0]
    return sorted(set(git('diff', '--name-only', '--no-renames', base)
                      + git('ls-files', '--others', '--exclude-standard')))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--why', action='store_true', help='show how each test reads the file')
    parser.add_argument('--since', metavar='REF', help='use the files that differ from REF in the working tree')
    parser.add_argument('paths', nargs='*')
    args = parser.parse_args()
    paths = [path.replace('\\', '/').removeprefix('./') for path in args.paths]
    if args.since:
        paths += changed_since(args.root, args.since)
    if not paths:
        parser.error('give file paths or --since REF')
    missing = [path for path in paths if not (args.root / path).exists()]
    for path in missing:
        print(f'note: {path} does not exist in the working tree (a deleted file is searched by name)', file=sys.stderr)
    found = tests_reading(args.root, paths)
    for test in sorted(found):
        print(test)
        if args.why:
            for target, how in sorted(found[test].items()):
                print(f'    {target}: {how}')
    if not found:
        print('No test file reads these paths.', file=sys.stderr)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
