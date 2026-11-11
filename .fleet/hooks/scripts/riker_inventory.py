# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
#!/usr/bin/env python3
"""Read-only Markdown rule inventory for AGENTS.md / CLAUDE.md.

Trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008
REQ-0010 ARC-0006 IMP-0006
"""
import hashlib
import os
import re
import stat
from pathlib import Path

from riker_io import RikerError, safe_path

BEGIN = '<!-- riker:rules begin -->'
END = '<!-- riker:rules end -->'
SOURCES = ('AGENTS.md', 'CLAUDE.md')
EXCLUDE = {'.git', 'temp', 'node_modules', '.agents', '.claude', '.codex'}
READONLY_REASON = 'Scoped instruction publication needs a host scope adapter'
_FENCE = re.compile(r'^\s*(`{3,}|~{3,})(.*)$')
_HEADING = re.compile(r'^(#{1,6})\s+(.*?)\s*#*\s*$')


def _closes(m, fence):
    """True if fence match m closes an open fence: same char, >= length, only whitespace after."""
    return (m is not None and m.group(1)[0] == fence[0]
            and len(m.group(1)) >= len(fence) and not m.group(2).strip())


def _sha(data):
    return hashlib.sha256(data.encode('utf-8')).hexdigest()


def _region_lines(lines):
    """Return (begin_idx, end_idx) of managed region lines, or None."""
    begins, ends = [], []
    for i, line in enumerate(lines):
        body = line.rstrip('\r\n')
        if body == BEGIN:
            begins.append(i)
        elif body == END:
            ends.append(i)
        elif BEGIN in body or END in body:
            raise RikerError('rules_drift', status=409)
    if not begins and not ends:
        return None
    if len(begins) != 1 or len(ends) != 1 or begins[0] > ends[0]:
        raise RikerError('rules_drift', status=409)
    return begins[0], ends[0]


def split_region(text):
    lines = text.splitlines(keepends=True)
    region = _region_lines(lines)
    if region is None:
        return text, None
    b, e = region
    managed = ''.join(lines[b + 1:e])
    return ''.join(lines[:b] + lines[e + 1:]), managed


def blocks(text, path):
    lines = text.splitlines(keepends=True)
    region = _region_lines(lines)
    offsets, pos = [], 0
    for line in lines:
        offsets.append(pos)
        pos += len(line)

    def managed(i):
        return region is not None and region[0] <= i <= region[1]

    out, headings, seen = [], [], {}
    fence = None
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        body = line.rstrip('\r\n')
        if managed(i):
            i += 1
            continue
        m = _FENCE.match(body)
        if fence is not None:
            if _closes(m, fence):
                fence = None
            i += 1
            continue
        if m:
            fence = m.group(1)
            i += 1
            continue
        h = _HEADING.match(body)
        if h:
            level = len(h.group(1))
            headings = [x for x in headings if x[0] < level] + [(level, h.group(2))]
            i += 1
            continue
        if not body.startswith('- '):
            i += 1
            continue
        start, last, inner = i, i, None
        j = i + 1
        while j < n and not managed(j):
            nb = lines[j].rstrip('\r\n')
            fm = _FENCE.match(nb)
            if inner is not None:
                last = j
                if _closes(fm, inner):
                    inner = None
                j += 1
                continue
            if not nb.strip():
                j += 1
                continue
            if nb[:1] not in (' ', '\t'):
                break
            if fm:
                inner = fm.group(1)
            last = j
            j += 1
        raw = ''.join(lines[start:last + 1])
        bhash = _sha(raw)
        occ = seen.get(bhash, 0)
        seen[bhash] = occ + 1
        clean = raw[2:].rstrip('\r\n')
        out.append({
            'id': _sha(f'{path}\0{bhash}\0{occ}')[:16],
            'title': clean.splitlines()[0][:80] if clean else '',
            'text': clean,
            'category': ' / '.join(t for _, t in headings),
            'source': path,
            'line': start + 1,
            'start': offsets[start],
            'end': offsets[last] + len(lines[last]),
            'block_hash': bhash,
        })
        i = last + 1
    return out


def _read(p):
    return p.read_bytes().decode('utf-8-sig')


def _words(text):
    return tuple(re.findall(r'\w+', text.lower())[:5])


def _candidates(found, extra):
    groups = []
    for blk in found:
        for g in groups:
            if (g[0]['text'] == blk['text']
                    and Path(g[0]['source']).parent == Path(blk['source']).parent
                    and all(b['source'] != blk['source'] for b in g)):
                g.append(blk)
                break
        else:
            groups.append([blk])
    result = []
    for g in groups:
        first = g[0]
        paths = {b['source'] for b in g}
        cand = {
            'id': _sha('\0'.join(sorted(b['id'] for b in g)))[:16],
            'title': first['title'], 'text': first['text'],
            'category': first['category'], 'mode': 'legacy', 'enabled': True,
            'editable': True, 'scope': '.',
            'guidance': 'legacy_guard' if 'AGENTS.md' in paths else 'legacy_host',
            'sources': [{k: b[k] for k in ('line', 'block_hash', 'start', 'end')}
                        | {'path': b['source']} for b in g],
            'divergent': False,
        }
        cand.update(extra(first))
        result.append(cand)
    keyed = {}
    for c in result:
        keyed.setdefault((c['scope'], c['category'], _words(c['text'])), []).append(c)
    for group in keyed.values():
        if len({c['text'] for c in group}) > 1:
            for c in group:
                c['divergent'] = True
    return result


def _is_reparse(path):
    try:
        st = os.lstat(path)
    except OSError:
        return True
    if stat.S_ISLNK(st.st_mode):
        return True
    return bool(getattr(st, 'st_file_attributes', 0) & 0x400)


def nested_inventory(root):
    root = Path(root)
    found = []
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDE
                             and not _is_reparse(os.path.join(dirpath, d)))
        rel_dir = Path(dirpath).relative_to(root)
        if rel_dir == Path('.'):
            continue
        for name in SOURCES:
            if name in filenames and not _is_reparse(os.path.join(dirpath, name)):
                rel = (rel_dir / name).as_posix()
                found.extend(blocks(_read(safe_path(root, rel)), rel))
    return _candidates(found, lambda b: {
        'editable': False, 'scope': Path(b['source']).parent.as_posix(),
        'readonly_reason': READONLY_REASON})


def inventory(root, include_nested=False):
    found = []
    for name in SOURCES:
        p = safe_path(root, name)
        if not p.is_file():
            continue
        found.extend(blocks(_read(p), name))
    result = _candidates(found, lambda b: {})
    if include_nested:
        result.extend(nested_inventory(root))
    return result


def unmanaged_text(root, path):
    text = _read(safe_path(root, path))
    lines = text.splitlines(keepends=True)
    region = _region_lines(lines)
    if region is None:
        return text
    b, e = region
    blanked = [ln[len(ln.rstrip('\r\n')):] for ln in lines[b:e + 1]]
    return ''.join(lines[:b] + blanked + lines[e + 1:])
