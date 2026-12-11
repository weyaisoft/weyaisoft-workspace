#!/usr/bin/env python3
"""Generate .fleet/codemap.md: every folder and file with its purpose, entry points and callers.

Usage: python scripts/code_map.py [--root PATH] [--output PATH] [--stdout]
The map is rebuilt from the files Git tracks or would track (ignored files, vendored and
build folders, and files reached through a link stay out) and is never edited by hand. Output is deterministic: the same files give the same bytes. No model
call and no network. Python files are read with the ast module; JavaScript, TypeScript, Go
and Rust with regular expressions; any text file counts as a caller of a file whose path it
names. The SessionStart brief calls refresh(), which reuses the saved map while nothing it is
built from has changed (see source_key) and rebuilds it otherwise.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
from pathlib import PurePosixPath, Path
import re
import subprocess
import sys
import time

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)  # never open a console window on Windows
MAP_NAME = '.fleet/codemap.md'  # Git-ignored; the SessionStart brief keeps it current.
KEY_NAME = 'fleet-codemap.json'  # In this checkout's own Git folder: never tracked, listed or shared by a worktree.
SETTLE_NS = 2 * 10**9  # A file modified this recently may change again with the same time (FAT keeps 2 seconds).
SKIPPED_FOLDERS = {'.git', 'node_modules', 'target', 'vendor', 'temp'}  # Vendored, build and scratch output.
PURPOSE_CHARS = 240  # One line per file; the file itself holds the rest.

HASH_COMMENTS = {'.py', '.sh', '.bash', '.ps1', '.psm1', '.yaml', '.yml', '.toml', '.rb', '.pl', '.r'}
SLASH_COMMENTS = {'.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.go', '.rs', '.java', '.kt',
                  '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.scss', '.css', '.php', '.dart'}
JS = {'.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.mts', '.cts'}
JS_RESOLVE = ('', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json')
SCRIPTS = {'.sh', '.bash', '.ps1', '.bat', '.cmd'}
SKIP_COMMENT = re.compile(r'(?i)^(?:!|-\*-|eslint|prettier|@ts-|ts-|jshint|global |copyright|\(c\)|spdx|licen[cs]e|'
                          r'pragma|type: ignore|noqa|pylint|fmt:|use strict|nolint|\+build|go:build|'
                          r'trace:|@(?:vitest|jest)-environment)')  # trace: retired requirement-trace headers.

JS_SPECIFIERS = re.compile(r'''(?:require\s*\(\s*|import\s*\(\s*|\bfrom\s*|^\s*import\s*)['"]([^'"\n]+)['"]''', re.M)
JS_EXPORTS = (
    re.compile(r'^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|'
               r'interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)', re.M),
    re.compile(r'^\s*exports\.([A-Za-z_$][\w$]*)\s*=', re.M),
    re.compile(r'^\s*module\.exports\.([A-Za-z_$][\w$]*)\s*=', re.M),
)
JS_EXPORT_LISTS = (re.compile(r'^\s*export\s*\{([^}]*)\}', re.M), re.compile(r'module\.exports\s*=\s*\{([^}]*)\}'))
GO_EXPORTS = re.compile(r'^(?:func|type)\s+([A-Z]\w*)', re.M)
RUST_EXPORTS = re.compile(r'^\s*pub\s+(?:async\s+)?(?:fn|struct|enum|trait|mod|type|const|static)\s+(\w+)', re.M)
TOKENS = re.compile(r'[\w.$@+\-/]+')


def git(root, *args):
    """A git command's output, run hidden with no console input."""
    return subprocess.run(['git', '-C', str(root), *args], capture_output=True, stdin=subprocess.DEVNULL,
                          creationflags=HIDDEN)


def git_files(root):
    result = git(root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z')
    if result.returncode:
        raise ValueError('git ls-files failed: ' + result.stderr.decode('utf-8', errors='replace').strip())
    names = {name for name in result.stdout.decode('utf-8').split('\0') if name}
    return sorted(name for name in names if name != MAP_NAME and inside(root, name)
                  and not SKIPPED_FOLDERS.intersection(PurePosixPath(name).parts[:-1]))


def inside(root, name):
    """A regular file reached without any link; Git for Windows lists files through junctions."""
    path = root / name
    try:
        return path.is_file() and not path.is_symlink() and path.resolve() == path.absolute()
    except OSError:
        return False


def read_text(path):
    with path.open('rb') as stream:
        data = stream.read(8192)
        if b'\0' in data:
            return None  # Binary: read no further.
        data += stream.read()
    try:
        return data.decode('utf-8-sig')
    except UnicodeDecodeError:
        return None


def one_line(text):
    text = ' '.join(text.replace('|', '/').split())
    sentence = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9`(])', text, maxsplit=1)[0]
    return sentence if len(sentence) <= PURPOSE_CHARS else sentence[:PURPOSE_CHARS - 1].rstrip() + '…'


def markdown_purpose(text):
    if text.startswith('---'):
        end = text.find('\n---', 3)
        front = text[3:end] if end > 0 else ''
        lines = front.splitlines()
        for index, line in enumerate(lines):
            match = re.match(r'description:\s*(.*)$', line)
            if match:
                value = match.group(1).strip()
                if value in ('', '>', '|', '>-', '|-'):
                    value = ' '.join(part.strip() for part in lines[index + 1:]
                                     if part.startswith((' ', '\t')) and part.strip())
                return value.strip('"\'')
        text = text[end + 4:] if end > 0 else text
    text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    heading = re.search(r'^#{1,6}\s+(.+)$', text, re.M)
    if heading:
        return heading.group(1).strip()
    return next((line.strip() for line in text.splitlines() if line.strip()), '')


def comment_purpose(text, suffix):
    in_block = False
    for line in text.splitlines():  # Stops at the first line of code, however long the header.
        stripped = line.strip()
        if not stripped or stripped.startswith('#!'):
            continue
        if suffix in ('.ps1', '.psm1') and stripped.startswith('<#'):
            stripped = stripped[2:].strip()
            in_block = True
        elif suffix in SLASH_COMMENTS and stripped.startswith('/*'):
            stripped = stripped[2:].lstrip('*').strip()
            in_block = True
        if in_block:
            stripped = stripped.split('*/')[0].split('#>')[0].lstrip('*').strip()
            if '*/' in line or '#>' in line:
                in_block = False
        elif suffix in SLASH_COMMENTS and stripped.startswith('//'):
            stripped = stripped.lstrip('/')
            stripped = (stripped[1:] if stripped.startswith('!') else stripped).strip()  # Rust //! module docs.
        elif suffix in HASH_COMMENTS and stripped.startswith('#'):
            stripped = stripped.lstrip('#').strip()
        else:
            if stripped.strip('\'";') in ('use strict',):
                continue
            return ''  # Code before any comment: no header to read.
        if stripped and not SKIP_COMMENT.match(stripped) and re.search(r'[A-Za-z]{3}', stripped):
            return stripped
    return ''


def python_info(text):
    """(purpose, entry points, imports) for Python source, or None when it does not parse."""
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError, MemoryError):  # Too deep to parse: read comments only.
        return None
    purpose = (ast.get_docstring(tree) or '').strip().split('\n\n')[0]
    names, script, imports, exported = [], False, [], None
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and not node.name.startswith('_'):
            names.append(node.name)
        elif isinstance(node, ast.If) and isinstance(node.test, ast.Compare) \
                and isinstance(node.test.left, ast.Name) and node.test.left.id == '__name__':
            script = True
        elif isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == '__all__' for t in node.targets) \
                and isinstance(node.value, (ast.List, ast.Tuple)):
            exported = [e.value for e in node.value.elts if isinstance(e, ast.Constant) and isinstance(e.value, str)]
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports.extend((0, alias.name, ()) for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imports.append((node.level, node.module or '', tuple(alias.name for alias in node.names)))
    entries = (['script'] if script else []) + (exported if exported is not None else names)
    return purpose, entries, imports


def js_info(text):
    names = []
    for pattern in JS_EXPORTS:
        names.extend(pattern.findall(text))
    for pattern in JS_EXPORT_LISTS:
        for group in pattern.findall(text):
            for part in group.split(','):
                part = part.split(':')[0].split(' as ')[-1].strip()
                if re.fullmatch(r'[A-Za-z_$][\w$]*', part):
                    names.append(part)
    if re.search(r'^\s*export\s+default\b', text, re.M) and 'default' not in names:
        names.append('default')
    script = text.startswith('#!') or 'require.main === module' in text
    return (['script'] if script else []) + sorted(set(names), key=names.index), JS_SPECIFIERS.findall(text)


def parents(name):
    """The file's folder, then each enclosing folder up to the repository root ('')."""
    folder = PurePosixPath(name).parent
    while True:
        yield '' if str(folder) == '.' else folder.as_posix()
        if str(folder) == '.':
            return
        folder = folder.parent


def join(folder, relative):
    parts = []
    for part in PurePosixPath(folder, relative).parts if folder else PurePosixPath(relative).parts:
        if part == '..':
            if not parts:
                return None
            parts.pop()
        elif part != '.':
            parts.append(part)
    return '/'.join(parts)


def resolve_python(name, level, module, imported, known):
    if level:
        folder = PurePosixPath(name).parent
        for _ in range(level - 1):
            folder = folder.parent
        bases = ['' if str(folder) == '.' else folder.as_posix()]
    else:
        bases = list(parents(name))
    found = []
    stem = module.replace('.', '/')
    for base in bases:
        prefix = join(base, stem) if stem else base
        if prefix is None:
            continue
        hits = [c for c in (prefix + '.py', (prefix + '/' if prefix else '') + '__init__.py') if c in known]
        hits += [c for c in ((prefix + '/' if prefix else '') + n + '.py' for n in imported) if c in known]
        if hits:
            found.extend(hits)
            break
    return found


def resolve_js(name, specifier, known):
    if not specifier.startswith(('./', '../')):
        return []
    target = join(str(PurePosixPath(name).parent) if '/' in name else '', specifier)
    if target is None:
        return []
    for candidate in [target + ext for ext in JS_RESOLVE] + [target + '/index' + ext for ext in JS_RESOLVE[1:]]:
        if candidate in known:
            return [candidate]
    return []


def path_references(name, text, known, unique_names):
    """Files whose path this text names, relative to its folder or any folder above it."""
    found = set()
    for token in set(TOKENS.findall(text)):
        token = token.strip('.,;:)(@$').lstrip('/')
        if '.' not in token:
            continue
        if '/' in token:
            for base in parents(name):
                candidate = join(base, token)
                if candidate in known:
                    found.add(candidate)
                    break
        elif token in unique_names:
            found.add(unique_names[token])
    found.discard(name)
    return found


def describe(root, files):
    known = set(files)
    counts = {}
    for name in files:
        base = PurePosixPath(name).name
        counts[base] = counts.get(base, 0) + 1
    unique_names = {PurePosixPath(n).name: n for n in files if counts[PurePosixPath(n).name] == 1}
    info, callers = {}, {name: set() for name in files}
    for name in files:
        suffix = PurePosixPath(name).suffix.lower()
        text = read_text(root / name)
        purpose, entries, uses = '', [], set()
        if text is not None:
            if suffix == '.py':
                parsed = python_info(text)
                if parsed:
                    purpose, entries, imports = parsed
                    purpose = purpose or comment_purpose(text, suffix)  # No docstring: the first comment.
                    for level, module, imported in imports:
                        uses.update(resolve_python(name, level, module, imported, known))
                else:
                    purpose = comment_purpose(text, suffix)
            elif suffix in JS:
                purpose = comment_purpose(text, suffix)
                entries, specifiers = js_info(text)
                for specifier in specifiers:
                    uses.update(resolve_js(name, specifier, known))
            elif suffix in ('.md', '.markdown', '.mdx'):
                purpose = markdown_purpose(text)
            elif suffix == '.json':
                try:
                    data = json.loads(text)
                except ValueError:
                    data = None
                if isinstance(data, dict):
                    purpose = next((data[k] for k in ('description', '$comment', 'title')
                                    if isinstance(data.get(k), str)), '')
            elif suffix in ('.html', '.htm'):
                title = re.search(r'<title>(.*?)</title>', text, re.S | re.I)
                purpose = title.group(1).strip() if title else ''
            elif suffix in HASH_COMMENTS or suffix in SLASH_COMMENTS:
                purpose = comment_purpose(text, suffix)
            if suffix == '.go':
                entries = (['script'] if re.search(r'^func main\(', text, re.M) else []) + GO_EXPORTS.findall(text)
            elif suffix == '.rs':
                entries = (['script'] if re.search(r'^fn main\(', text, re.M) else []) + RUST_EXPORTS.findall(text)
            elif suffix in SCRIPTS or (text.startswith('#!') and not entries):
                entries = ['script'] + entries
            uses.update(path_references(name, text, known, unique_names))
        uses.discard(name)
        for target in uses:
            callers[target].add(name)
        info[name] = (one_line(purpose) if purpose else '', list(dict.fromkeys(entries)))
    return info, callers


def render(root, files=None):
    root = Path(root).resolve()
    files = git_files(root) if files is None else files
    info, callers = describe(root, files)
    folders = {}
    for name in files:
        folder = PurePosixPath(name).parent.as_posix()
        folders.setdefault('' if folder == '.' else folder, []).append(name)
    lines = ['# Code map', '',
             'Generated by `scripts/code_map.py` from the files Git tracks or would track. Never edit it by hand;',
             'rebuild it with `python scripts/code_map.py` (the SessionStart hook does this). Each file line gives',
             'its purpose, its entry points (`script` when it runs directly) and its callers: the files that',
             'import it or name its path.', '']
    for folder in sorted(folders):
        readme = next((n for n in folders[folder] if PurePosixPath(n).name.lower() in ('readme.md', '__init__.py')), None)
        purpose = info[readme][0] if readme else ''
        count = len(folders[folder])
        heading = f'## {folder or "."}/ ({count} file{"" if count == 1 else "s"})'
        lines.append(heading + (': ' + purpose if purpose else ''))
        for name in sorted(folders[folder]):
            purpose, entries = info[name]
            line = '- ' + name + (': ' + purpose if purpose else '')
            if entries:
                line += ' | entry: ' + ', '.join(entries)
            if callers[name]:
                line += ' | callers: ' + ', '.join(sorted(callers[name]))
            lines.append(line)
        lines.append('')
    return '\n'.join(lines), len(files)


def write(root, output=None, files=None):
    """Rebuild the map; writes only when its bytes change. Returns (path, file count, changed)."""
    root = Path(root).resolve()
    text, count = render(root, files)
    path = Path(output) if output else root / MAP_NAME
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError('refusing to write the code map through a link: ' + str(path))
    data = text.encode('utf-8')
    changed = not path.is_file() or path.read_bytes() != data
    if changed:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return path, count, changed


def source_key(root, files):
    """(key, settled). The key is a digest of everything the map is built from: this script, the commit checked
    out, and each listed file's path, size and modified time (and, outside Windows, its change time, which no tool
    can set back). An edited, new, deleted or renamed file, a new commit or a new version of this script each give
    a different key. settled is False when a file was modified within SETTLE_NS of now: a file system clock ticks
    coarsely, so a second write in the same tick could keep the same time, and such a key is not trusted later."""
    now = time.time_ns()
    digest = hashlib.sha256(Path(__file__).read_bytes())
    digest.update(git(root, 'rev-parse', '-q', '--verify', 'HEAD').stdout.strip() + b'\n')
    newest = 0
    for name in files:
        stat = os.stat(root / name)
        changed = stat.st_ctime_ns if os.name != 'nt' else 0
        digest.update(f'{name}\0{stat.st_size}\0{stat.st_mtime_ns}\0{changed}\n'.encode('utf-8'))
        newest = max(newest, stat.st_mtime_ns, changed)
    return digest.hexdigest(), newest < now - SETTLE_NS


def stamp(path):
    """The map file's size and modified time, or None when it is missing: a map edited or removed is rebuilt."""
    try:
        stat = path.stat()
    except OSError:
        return None
    return [stat.st_size, stat.st_mtime_ns]


def refresh(root):
    """Keep the map current for the session brief. Returns (path, file count, rebuilt): the saved map is reused
    when its source key matches the one saved beside it, and rebuilt otherwise. The key is taken before any file is
    read, so a file that changes during the rebuild leaves a key that no longer matches and the next call rebuilds;
    a key that is not settled is not saved, so the next call rebuilds too."""
    root = Path(root).resolve()
    files = git_files(root)
    key, settled = source_key(root, files)
    path = root / MAP_NAME
    result = git(root, 'rev-parse', '--git-path', KEY_NAME)
    if result.returncode:
        raise ValueError('git rev-parse failed: ' + result.stderr.decode('utf-8', errors='replace').strip())
    record = root / result.stdout.decode('utf-8').strip()
    try:
        saved = json.loads(record.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        saved = None
    current = stamp(path)
    if current is not None and isinstance(saved, dict) and saved.get('key') == key and saved.get('map') == current:
        return path, len(files), False
    path, count, _ = write(root, files=files)
    temporary = record.with_name(record.name + '.tmp')
    temporary.write_text(json.dumps({'key': key if settled else None, 'map': stamp(path)}) + '\n', encoding='utf-8')
    temporary.replace(record)
    return path, count, True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, help='where to write the map (default: .fleet/codemap.md under the root)')
    parser.add_argument('--stdout', action='store_true', help='print the map instead of writing it')
    args = parser.parse_args()
    try:
        if args.stdout:
            text, _ = render(args.root)
            sys.stdout.buffer.write(text.encode('utf-8'))
            return 0
        path, count, changed = write(args.root, args.output)
    except (OSError, ValueError) as exc:
        print(f'Code map failed: {exc}', file=sys.stderr)
        return 1
    print(f'{"Wrote" if changed else "Unchanged"}: {path} ({count} files).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
