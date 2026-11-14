#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Optional staged-secret scan. Preserve the repository's existing hook chain.

Usage: python scripts/git_hooks.py pre-commit
This performs read-only Git operations; no hook is installed by this script.
"""
import os
from pathlib import Path
import re
import subprocess
import sys

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
ALLOW = 'pragma: allowlist secret'
SECRETS = [
    ('private key', re.compile(r'-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----')),
    ('GitHub token', re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})')),
    ('API key', re.compile(r'\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}')),
    ('AWS access key', re.compile(r'\b(?:AKIA|ASIA)[0-9A-Z]{16}\b')),
    ('Google API key', re.compile(r'\bAIza[0-9A-Za-z_-]{35}\b')),
    ('Slack token', re.compile(r'\bxox[abprs]-[A-Za-z0-9-]{10,}')),
    ('credential assignment', re.compile(r'''(?i)\b(?:api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["']([^"'\s]{12,})["']''')),
]
SECRET_FILES = re.compile(r'(?i)(?:^|/)(?:\.env(?:\.[^/]+)?|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx))$')
SAFE_FILES = re.compile(r'(?i)(?:^|/)\.env\.(?:example|sample|template)$')


def git_environment():
    return {key: value for key, value in os.environ.items() if not key.upper().startswith('GIT_')}


def run(args, cwd=None):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding='utf-8', errors='replace', creationflags=HIDDEN)


def scan_diff(diff):
    findings, path, line_no, in_hunk = [], None, 0, False
    for line in diff.splitlines():
        if line.startswith('diff --git '):
            in_hunk = False
        elif line.startswith('+++ ') and not in_hunk:
            name = line[4:].strip('"')
            path = name[2:] if name.startswith('b/') else None
        elif line.startswith('@@'):
            in_hunk = True
            match = re.search(r'\+(\d+)', line)
            line_no = int(match.group(1)) if match else 0
        elif line.startswith('+') and path:
            if ALLOW not in line:
                for kind, pattern in SECRETS:
                    if pattern.search(line[1:]):
                        findings.append((path, line_no, kind))
                        break
            line_no += 1
    return findings


def pre_commit(root):
    names = run(['git', 'diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT'], root)
    diff = run(['git', 'diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--text', '--diff-filter=ACMRT', '--src-prefix=a/', '--dst-prefix=b/'], root)
    if names.returncode or diff.returncode:
        print('Secret scan refused: could not read staged changes.', file=sys.stderr)
        return 1
    files = [p for p in names.stdout.split('\0') if SECRET_FILES.search(p) and not SAFE_FILES.search(p)]
    findings = scan_diff(diff.stdout)
    for path in files:
        print(f'{path}: possible secrets file; only safe examples belong in Git.')
    for path, line, kind in findings:
        print(f'{path}:{line}: possible {kind}; value withheld.')
    return int(bool(files or findings))


if __name__ == '__main__':
    if sys.argv[1:] != ['pre-commit']:
        raise SystemExit(__doc__)
    result = run(['git', 'rev-parse', '--show-toplevel'])
    if result.returncode:
        raise SystemExit('Secret scan refused: not a Git repository.')
    raise SystemExit(pre_commit(Path(result.stdout.strip())))
