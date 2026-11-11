# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
#!/usr/bin/env python3
"""Riker transactional journal: preview, apply, journal, pending, recover.

Trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008
REQ-0010 ARC-0006 IMP-0006
"""
import base64
import binascii
import difflib
import json
import os
import stat
import uuid
from pathlib import Path

from riker_io import RikerError, safe_path, strict_load, encode, sha, file_hash, validate  # noqa: F401

RUNTIME = "temp/riker"
LOCK_REL = RUNTIME + "/write.lock"
JOURNAL_REL = RUNTIME + "/journal"
INCOMPLETE = ("prepared", "committing", "recovering")
STATES = ("prepared", "committing", "committed", "recovering", "rolled_back")
RECOVERABLE = ("prepared", "committing", "recovering", "committed")
LOCK_GUIDANCE = ("writer lock present; if no Riker process is running, inspect "
                 "journal(), remove temp/riker/write.lock manually, then run "
                 "recover() for incomplete transactions before any new write")
ROOT_FILES = ("AGENTS.md", "CLAUDE.md")
DATA_EXT = (".json", ".yaml", ".yml")
SENSITIVE = ("private", "secret", "password", "credential", "token", "key")
EXEC_EXT = (".exe", ".bat", ".cmd", ".com", ".ps1", ".sh", ".py", ".pyw", ".js",
            ".msi", ".dll", ".so", ".dylib", ".bin", ".vbs", ".jar")
MANIFEST_KEYS = {"id", "operation", "status", "entries"}
ENTRY_KEYS = {"path", "before_hash", "after_hash", "before_file", "after_file"}


def _err(code, status=400):
    return RikerError(code, status=status)


def _conflict():
    return _err("conflict", 409)


# ---------------------------------------------------------------- paths ----

def _root(root):
    r = Path(root)
    if not r.is_absolute():
        raise _err("root_not_absolute")
    return r


def _norm(rel):
    if not isinstance(rel, str) or not rel or "\x00" in rel:
        raise _err("path_invalid")
    rel = rel.replace("\\", "/")
    if rel.startswith("/") or (len(rel) > 1 and rel[1] == ":"):
        raise _err("path_invalid")
    parts = rel.split("/")
    for p in parts:
        if p in ("", ".", ".."):
            raise _err("path_invalid")
    return "/".join(parts)


def _check_names(parts):
    for p in parts:
        low = p.lower()
        if p.startswith(".") or low.startswith(".env") or low == "env":
            raise _err("path_forbidden", 403)
        if any(s in low for s in SENSITIVE):
            raise _err("path_forbidden", 403)


def _check_regular(path):
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        raise _err("path_forbidden", 403)
    return st


def _read_path(root, rel):
    rel = _norm(rel)
    parts = rel.split("/")
    _check_names(parts)
    if parts[0].lower() == "temp":
        raise _err("path_forbidden", 403)
    p = Path(safe_path(root, rel))
    _check_regular(p)
    return rel, p


def _write_path(root, rel):
    rel, p = _read_path(root, rel)
    parts = rel.split("/")
    low = rel.lower()
    if len(parts) == 1:
        if parts[0] not in ROOT_FILES and not low.endswith(DATA_EXT):
            raise _err("path_forbidden", 403)
    else:
        if parts[0] not in ("PRD", "records") or len(parts) != 2:
            raise _err("path_forbidden", 403)
        if not low.endswith(DATA_EXT):
            raise _err("path_forbidden", 403)
    if low == "prd/traceability.json" or "schema" in low or low.endswith(EXEC_EXT):
        raise _err("path_forbidden", 403)
    st = _check_regular(p)
    if st is not None and os.name != "nt" and st.st_mode & (stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH):
        raise _err("path_forbidden", 403)
    return rel, p


def _hash_of(p):
    if _check_regular(p) is None:
        return None
    with open(p, "rb") as fh:
        return sha(fh.read())


def _valid_hash(h):
    return h is None or (isinstance(h, str) and len(h) == 64
                         and all(c in "0123456789abcdef" for c in h))


def _valid_id(tid):
    if not isinstance(tid, str) or len(tid) != 32:
        return False
    try:
        return uuid.UUID(hex=tid).hex == tid
    except ValueError:
        return False


# -------------------------------------------------------------- runtime ----

def _runtime(root, rel, make=True):
    """Resolve runtime path via safe_path; create directories level by level."""
    parts = rel.split("/")
    for i in range(1, len(parts) + 1):
        sub = "/".join(parts[:i])
        p = Path(safe_path(root, sub))
        if os.path.islink(p):
            raise _err("path_forbidden", 403)
        if make:
            try:
                os.mkdir(p)
            except FileExistsError:
                pass
        if os.path.exists(p) and not os.path.isdir(p):
            raise _err("path_forbidden", 403)
    return Path(safe_path(root, rel))


def _runtime_file(root, rel):
    p = Path(safe_path(root, rel))
    if os.path.islink(p):
        raise _err("path_forbidden", 403)
    return p


def _fsync_dir(d):
    try:
        fd = os.open(str(d), os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _write_new(path, data):
    fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_BINARY", 0), 0o600)
    try:
        view = memoryview(data)
        while view:
            n = os.write(fd, view)
            view = view[n:]
        os.fsync(fd)
    finally:
        os.close(fd)


def _write_manifest(root, tid, manifest):
    validate(root, manifest, 'riker-journal.schema.json')
    d = _runtime(root, JOURNAL_REL + "/" + tid)
    target = _runtime_file(root, JOURNAL_REL + "/" + tid + "/manifest.json")
    tmp = _runtime_file(root, JOURNAL_REL + "/" + tid + "/manifest." + uuid.uuid4().hex + ".tmp")
    data = json.dumps(manifest, sort_keys=True, indent=2).encode("utf-8")
    _write_new(tmp, data)
    os.replace(str(tmp), str(target))
    _fsync_dir(d)


def _no_dupes(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("dup")
        out[k] = v
    return out


def _load_manifest(root, tid):
    try:
        p = _runtime_file(root, JOURNAL_REL + "/" + tid + "/manifest.json")
        if _check_regular(p) is None:
            raise ValueError("missing")
        with open(p, "rb") as fh:
            m = json.loads(fh.read().decode("utf-8"), object_pairs_hook=_no_dupes)
        validate(root, m, 'riker-journal.schema.json')
        if not isinstance(m, dict) or set(m) != MANIFEST_KEYS:
            raise ValueError("shape")
        if m["id"] != tid or m["status"] not in STATES or not isinstance(m["operation"], str):
            raise ValueError("fields")
        if not isinstance(m["entries"], list):
            raise ValueError("entries")
        seen = set()
        for i, e in enumerate(m["entries"]):
            if not isinstance(e, dict) or set(e) != ENTRY_KEYS:
                raise ValueError("entry")
            rel, _ = _write_path(root, e["path"])
            if rel != e["path"] or rel in seen:
                raise ValueError("path")
            seen.add(rel)
            if not _valid_hash(e["before_hash"]) or not _valid_hash(e["after_hash"]):
                raise ValueError("hash")
            if (e["before_hash"] is None) != (e["before_file"] is None):
                raise ValueError("before")
            if (e["after_hash"] is None) != (e["after_file"] is None):
                raise ValueError("after")
            if e["before_file"] not in (None, "before/%d" % i) or e["after_file"] not in (None, "after/%d" % i):
                raise ValueError("blob")
        return m
    except RikerError:
        raise _err("journal_invalid", 500)
    except (OSError, ValueError, UnicodeDecodeError, TypeError, KeyError):
        raise _err("journal_invalid", 500)


def _journal_ids(root):
    try:
        base = Path(safe_path(root, JOURNAL_REL))
    except RikerError:
        raise _err("journal_invalid", 500)
    if os.path.islink(base):
        raise _err("journal_invalid", 500)
    if not os.path.exists(base):
        return []
    if not os.path.isdir(base):
        raise _err("journal_invalid", 500)
    ids = []
    for name in sorted(os.listdir(base)):
        if not _valid_id(name):
            continue
        p = base / name
        if os.path.islink(p) or not os.path.isdir(p):
            raise _err("journal_invalid", 500)
        try:
            safe_path(root, JOURNAL_REL + "/" + name)
        except RikerError:
            raise _err("journal_invalid", 500)
        ids.append(name)
    return ids


def _read_blob(root, tid, ref, expected_hash):
    if ref is None:
        return None
    p = _runtime_file(root, JOURNAL_REL + "/" + tid + "/" + ref)
    if _check_regular(p) is None:
        raise _err("journal_invalid", 500)
    with open(p, "rb") as fh:
        data = fh.read()
    if sha(data) != expected_hash:
        raise _err("journal_invalid", 500)
    return data


# ----------------------------------------------------------------- lock ----

def _acquire(root):
    _runtime(root, RUNTIME)
    lock = _runtime_file(root, LOCK_REL)
    try:
        fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        e = _err("writer_busy", 409)
        e.guidance = LOCK_GUIDANCE
        raise e
    try:
        os.write(fd, ("%d\n" % os.getpid()).encode("ascii"))
        os.fsync(fd)
    finally:
        os.close(fd)
    return lock


def _release(lock):
    try:
        os.unlink(str(lock))
    except FileNotFoundError:
        pass


def _scan_incomplete(root):
    for tid in _journal_ids(root):
        if _load_manifest(root, tid)["status"] in INCOMPLETE:
            raise _err("transaction_incomplete", 409)


# --------------------------------------------------------------- target ----

def _ensure_parent(root, rel):
    parts = rel.split("/")[:-1]
    for i in range(1, len(parts) + 1):
        p = Path(safe_path(root, "/".join(parts[:i])))
        if os.path.islink(p):
            raise _err("path_forbidden", 403)
        if not os.path.exists(p):
            os.mkdir(p)
        elif not os.path.isdir(p):
            raise _err("path_forbidden", 403)


def _replace_target(root, path, data):
    rel, target = _write_path(root, path)
    if data is None:
        os.unlink(str(target))
        _fsync_dir(target.parent)
        return
    _ensure_parent(root, rel)
    tmp = target.parent / (".%s.riker-%s.tmp" % (target.name, uuid.uuid4().hex))
    try:
        _write_new(tmp, data)
        os.replace(str(tmp), str(target))
    except BaseException:
        try:
            os.unlink(str(tmp))
        except OSError:
            pass
        raise
    _fsync_dir(target.parent)


# ------------------------------------------------------------------ API ----

def _text(data):
    if data is None:
        return []
    try:
        return data.decode("utf-8").splitlines(keepends=True)
    except UnicodeDecodeError:
        raise _err("encoding_invalid", 422)


def _validate_inputs(root, changes, expected, operation):
    if not isinstance(operation, str) or not operation or len(operation) > 200:
        raise _err("operation_invalid")
    if not isinstance(changes, dict) or not changes or not isinstance(expected, dict):
        raise _err("proposal_invalid")
    exp = {}
    for k, v in expected.items():
        rel, _ = _read_path(root, k)
        if rel in exp or not _valid_hash(v):
            raise _err("proposal_invalid")
        exp[rel] = v
    ch = {}
    for k, v in changes.items():
        rel, _ = _write_path(root, k)
        if rel in ch or rel not in exp:
            raise _err("proposal_invalid")
        if v is not None and not isinstance(v, (bytes, bytearray)):
            raise _err("proposal_invalid")
        if v is None and exp[rel] is None:
            raise _err("proposal_invalid")
        ch[rel] = None if v is None else bytes(v)
    return ch, exp


def _verify_expected(root, exp):
    current = {}
    for rel, h in exp.items():
        _, p = _read_path(root, rel)
        cur = _hash_of(p)
        if cur != h:
            raise _conflict()
        current[rel] = cur
    return current


def preview(root, changes, expected, operation):
    root = _root(root)
    ch, exp = _validate_inputs(root, changes, expected, operation)
    _verify_expected(root, exp)
    diffs = []
    for rel in sorted(ch):
        _, p = _write_path(root, rel)
        before = None
        if _check_regular(p) is not None:
            with open(p, "rb") as fh:
                before = fh.read()
        if (None if before is None else sha(before)) != exp[rel]:
            raise _conflict()
        after = ch[rel]
        diff = "".join(difflib.unified_diff(_text(before), _text(after),
                                            fromfile="a/" + rel, tofile="b/" + rel))
        diffs.append({"path": rel, "before_hash": exp[rel],
                      "after_hash": None if after is None else sha(after), "diff": diff})
    return {
        "id": uuid.uuid4().hex,
        "operation": operation,
        "expected": {k: exp[k] for k in sorted(exp)},
        "changes": {k: (None if ch[k] is None else base64.b64encode(ch[k]).decode("ascii"))
                    for k in sorted(ch)},
        "diffs": diffs,
    }


def _decode_proposal(root, proposal):
    if not isinstance(proposal, dict):
        raise _err("proposal_invalid")
    if not {"id", "operation", "expected", "changes"} <= set(proposal):
        raise _err("proposal_invalid")
    tid = proposal["id"]
    if not _valid_id(tid):
        raise _err("proposal_invalid")
    raw = proposal["changes"]
    if not isinstance(raw, dict):
        raise _err("proposal_invalid")
    decoded = {}
    for k, v in raw.items():
        if v is None:
            decoded[k] = None
        elif isinstance(v, str):
            try:
                decoded[k] = base64.b64decode(v.encode("ascii"), validate=True)
            except (binascii.Error, ValueError, UnicodeEncodeError):
                raise _err("proposal_invalid")
        else:
            raise _err("proposal_invalid")
    ch, exp = _validate_inputs(root, decoded, proposal["expected"], proposal["operation"])
    diffs = proposal.get("diffs")
    if diffs is not None:
        if not isinstance(diffs, list):
            raise _err("proposal_invalid")
        for d in diffs:
            if not isinstance(d, dict) or d.get("path") not in ch:
                raise _err("proposal_invalid")
            after = ch[d["path"]]
            if d.get("before_hash") != exp[d["path"]] or \
                    d.get("after_hash") != (None if after is None else sha(after)):
                raise _err("proposal_invalid")
    return tid, proposal["operation"], ch, exp


def apply(root, proposal):
    root = _root(root)
    tid, operation, ch, exp = _decode_proposal(root, proposal)
    lock = None
    try:
        lock = _acquire(root)
        _scan_incomplete(root)
        _runtime(root, JOURNAL_REL)
        jdir = Path(safe_path(root, JOURNAL_REL + "/" + tid))
        stage = tid + ".preparing"
        sdir = Path(safe_path(root, JOURNAL_REL + "/" + stage))
        if os.path.lexists(jdir) or os.path.lexists(sdir):
            raise _conflict()
        _verify_expected(root, exp)
        os.mkdir(sdir)
        _runtime(root, JOURNAL_REL + "/" + stage + "/before")
        _runtime(root, JOURNAL_REL + "/" + stage + "/after")
        entries = []
        for i, rel in enumerate(sorted(ch)):
            _, p = _write_path(root, rel)
            before_ref = after_ref = None
            before_hash = exp[rel]
            if before_hash is not None:
                with open(p, "rb") as fh:
                    data = fh.read()
                if sha(data) != before_hash:
                    raise _conflict()
                before_ref = "before/%d" % i
                _write_new(_runtime_file(root, JOURNAL_REL + "/" + stage + "/" + before_ref), data)
                _read_blob(root, stage, before_ref, before_hash)
            after = ch[rel]
            after_hash = None if after is None else sha(after)
            if after is not None:
                after_ref = "after/%d" % i
                _write_new(_runtime_file(root, JOURNAL_REL + "/" + stage + "/" + after_ref), after)
                _read_blob(root, stage, after_ref, after_hash)
            entries.append({"path": rel, "before_hash": before_hash, "after_hash": after_hash,
                            "before_file": before_ref, "after_file": after_ref})
        _fsync_dir(sdir / "before")
        _fsync_dir(sdir / "after")
        manifest = {"id": tid, "operation": operation, "status": "prepared", "entries": entries}
        _write_manifest(root, stage, manifest)
        os.rename(str(sdir), str(jdir))
        _fsync_dir(jdir.parent)
        _verify_expected(root, exp)
        manifest["status"] = "committing"
        _write_manifest(root, tid, manifest)
        for e in entries:
            _, p = _write_path(root, e["path"])
            if _hash_of(p) != e["before_hash"]:
                raise _conflict()
            data = _read_blob(root, tid, e["after_file"], e["after_hash"])
            _replace_target(root, e["path"], data)
        manifest["status"] = "committed"
        _write_manifest(root, tid, manifest)
        return {"transaction_id": tid, "status": "committed",
                "files": [e["path"] for e in entries]}
    finally:
        if lock is not None:
            _release(lock)


def journal(root):
    root = _root(root)
    out = []
    for tid in _journal_ids(root):
        m = _load_manifest(root, tid)
        out.append({"id": m["id"], "status": m["status"], "operation": m["operation"],
                    "files": [e["path"] for e in m["entries"]]})
    return out


def pending(root):
    root = _root(root)
    _scan_incomplete(root)
    lock = Path(safe_path(root, LOCK_REL))
    if os.path.lexists(lock):
        e = _err("writer_busy", 409)
        e.guidance = LOCK_GUIDANCE
        raise e
    return None


def recover(root, id):
    root = _root(root)
    tid = id
    if not _valid_id(tid):
        raise _err("transaction_invalid")
    lock = None
    try:
        lock = _acquire(root)
        if tid not in _journal_ids(root):
            raise _err("transaction_not_found", 404)
        m = _load_manifest(root, tid)
        if m["status"] not in RECOVERABLE:
            raise _err("transaction_state_invalid", 409)
        entries = m["entries"]
        for e in entries:
            _, p = _write_path(root, e["path"])
            if _hash_of(p) not in (e["before_hash"], e["after_hash"]):
                raise _conflict()
        befores = []
        for e in entries:
            befores.append(_read_blob(root, tid, e["before_file"], e["before_hash"]))
            _read_blob(root, tid, e["after_file"], e["after_hash"])
        m["status"] = "recovering"
        _write_manifest(root, tid, m)
        for e, data in zip(entries, befores):
            _, p = _write_path(root, e["path"])
            cur = _hash_of(p)
            if cur == e["before_hash"]:
                continue
            if cur != e["after_hash"]:
                raise _conflict()
            _replace_target(root, e["path"], data)
        m["status"] = "rolled_back"
        _write_manifest(root, tid, m)
        return {"transaction_id": tid, "status": "rolled_back",
                "files": [e["path"] for e in entries]}
    finally:
        if lock is not None:
            _release(lock)
