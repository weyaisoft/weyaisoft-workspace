# trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
"""Strict IO utilities for Riker.

Trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008
REQ-0010 ARC-0006 IMP-0006
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import stat
from pathlib import Path
from typing import Any

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import SchemaError

ROOT = Path(__file__).resolve().parents[1]

_SCHEMA_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*\.schema\.json$")
_REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


class RikerError(Exception):
    def __init__(self, code: str, detail: str = "", status: int = 422) -> None:
        super().__init__(code if not detail else f"{code}: {detail}")
        self.code = code
        self.detail = detail
        self.status = status


# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

def _reject_link(st: os.stat_result) -> None:
    if stat.S_ISLNK(st.st_mode):
        raise RikerError("unsafe_path", "symbolic link component refused")
    attrs = getattr(st, "st_file_attributes", 0) or 0
    if attrs & _REPARSE:
        raise RikerError("unsafe_path", "reparse point component refused")


def safe_path(root: Any, relative: Any) -> Path:
    if not isinstance(relative, str) or not relative:
        raise RikerError("unsafe_path", "relative path required")
    if "\\" in relative or ":" in relative or "\x00" in relative:
        raise RikerError("unsafe_path", "forbidden character in path")
    if relative.startswith("/"):
        raise RikerError("unsafe_path", "path must be relative")
    parts = relative.split("/")
    for part in parts:
        if part in ("", ".", ".."):
            raise RikerError("unsafe_path", "empty or traversal component")
        if part.lower() == ".git":
            raise RikerError("unsafe_path", "repository metadata refused")
    try:
        base = Path(root)
    except TypeError:
        raise RikerError("unsafe_path", "invalid root") from None
    if not base.is_absolute():
        raise RikerError("unsafe_path", "root must be absolute")
    try:
        if base.resolve() != base:
            raise RikerError("unsafe_path", "root must be canonical")
        _reject_link(os.lstat(base))
    except RikerError:
        raise
    except OSError:
        raise RikerError("unsafe_path", "root not accessible") from None
    current = base
    for part in parts:
        current = current / part
        try:
            st = os.lstat(current)
        except FileNotFoundError:
            break
        except NotADirectoryError:
            raise RikerError("unsafe_path", "parent is not a directory") from None
        except OSError:
            raise RikerError("unsafe_path", "path not accessible") from None
        _reject_link(st)
    return base.joinpath(*parts)


# ---------------------------------------------------------------------------
# Tree validation
# ---------------------------------------------------------------------------

def _check_tree(value: Any, stack: set | None = None) -> None:
    if stack is None:
        stack = set()
    if value is None or isinstance(value, (bool, str)):
        return
    if isinstance(value, int):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise RikerError("invalid_document", "non-finite number refused")
        return
    if isinstance(value, (list, dict)):
        ident = id(value)
        if ident in stack:
            raise RikerError("invalid_document", "cyclic structure refused")
        stack.add(ident)
        try:
            if isinstance(value, list):
                for item in value:
                    _check_tree(item, stack)
            else:
                for key, item in value.items():
                    if not isinstance(key, str):
                        raise RikerError("invalid_document", "mapping keys must be strings")
                    _check_tree(item, stack)
        finally:
            stack.discard(ident)
        return
    raise RikerError("invalid_document", "unsupported value type")


def _canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, allow_nan=False, ensure_ascii=False,
                      separators=(",", ":"))


# ---------------------------------------------------------------------------
# JSON
# ---------------------------------------------------------------------------

class _JsonReject(ValueError):
    pass


def _json_pairs(pairs: list) -> dict:
    out: dict = {}
    for key, value in pairs:
        if key in out:
            raise _JsonReject("duplicate")
        out[key] = value
    return out


def _json_constant(_name: str) -> Any:
    raise _JsonReject("constant")


def _load_json(text: str) -> Any:
    return json.loads(text, object_pairs_hook=_json_pairs, parse_constant=_json_constant)


# ---------------------------------------------------------------------------
# YAML
# ---------------------------------------------------------------------------

_YAML_ALLOWED_TAGS = {
    "tag:yaml.org,2002:null",
    "tag:yaml.org,2002:bool",
    "tag:yaml.org,2002:int",
    "tag:yaml.org,2002:float",
    "tag:yaml.org,2002:str",
    "tag:yaml.org,2002:seq",
    "tag:yaml.org,2002:map",
}


class _YamlReject(yaml.YAMLError):
    pass


class _StrictLoader(yaml.SafeLoader):
    yaml_implicit_resolvers = {
        key: [(tag, rx) for tag, rx in resolvers
              if tag not in ("tag:yaml.org,2002:timestamp",
                             "tag:yaml.org,2002:merge",
                             "tag:yaml.org,2002:value")]
        for key, resolvers in yaml.SafeLoader.yaml_implicit_resolvers.items()
    }

    def compose_node(self, parent, index):  # type: ignore[override]
        if self.check_event(yaml.AliasEvent):
            raise _YamlReject("alias")
        event = self.peek_event()
        if getattr(event, "anchor", None) is not None:
            raise _YamlReject("anchor")
        return super().compose_node(parent, index)

    def construct_object(self, node, deep=False):  # type: ignore[override]
        if node.tag not in _YAML_ALLOWED_TAGS:
            raise _YamlReject("tag")
        return super().construct_object(node, deep=deep)

    def construct_mapping(self, node, deep=False):  # type: ignore[override]
        if not isinstance(node, yaml.MappingNode):
            raise _YamlReject("mapping")
        out: dict = {}
        for key_node, value_node in node.value:
            if key_node.tag != "tag:yaml.org,2002:str":
                raise _YamlReject("key")
            key = self.construct_object(key_node, deep=deep)
            if not isinstance(key, str) or key in out or key == "<<":
                raise _YamlReject("key")
            out[key] = self.construct_object(value_node, deep=deep)
        return out

    def construct_yaml_map(self, node):  # type: ignore[override]
        data: dict = {}
        yield data
        data.update(self.construct_mapping(node, deep=True))

    def construct_yaml_bool(self, node):  # type: ignore[override]
        value = self.construct_scalar(node)
        if value == "true":
            return True
        if value == "false":
            return False
        raise _YamlReject("bool")

    def construct_yaml_float(self, node):  # type: ignore[override]
        value = super().construct_yaml_float(node)
        if not math.isfinite(value):
            raise _YamlReject("float")
        return value


_StrictLoader.add_constructor("tag:yaml.org,2002:map", _StrictLoader.construct_yaml_map)
_StrictLoader.add_constructor("tag:yaml.org,2002:bool", _StrictLoader.construct_yaml_bool)
_StrictLoader.add_constructor("tag:yaml.org,2002:float", _StrictLoader.construct_yaml_float)


class _StrictDumper(yaml.SafeDumper):
    def ignore_aliases(self, data):  # type: ignore[override]
        return True


def _load_yaml(text: str) -> Any:
    loader = _StrictLoader(text)
    try:
        return loader.get_single_data()
    finally:
        loader.dispose()


# ---------------------------------------------------------------------------
# Public load / encode
# ---------------------------------------------------------------------------

def _fmt(format: Any) -> str:
    if format not in ("json", "yaml"):
        raise RikerError("invalid_format", "format must be json or yaml")
    return format


def strict_load(text: Any, format: str = "json") -> Any:
    fmt = _fmt(format)
    if isinstance(text, (bytes, bytearray)):
        try:
            text = bytes(text).decode("utf-8")
        except UnicodeDecodeError:
            raise RikerError("invalid_document", f"expected UTF-8 {fmt} document") from None
    if not isinstance(text, str):
        raise RikerError("invalid_document", f"expected {fmt} text")
    try:
        data = _load_json(text) if fmt == "json" else _load_yaml(text)
    except RikerError:
        raise
    except (ValueError, yaml.YAMLError, RecursionError, TypeError):
        raise RikerError("invalid_document", f"malformed or unsupported {fmt} document") from None
    try:
        _check_tree(data)
    except RecursionError:
        raise RikerError("invalid_document", f"{fmt} document too deep") from None
    return data


def encode(value: Any, format: str = "json") -> bytes:
    fmt = _fmt(format)
    try:
        _check_tree(value)
    except RecursionError:
        raise RikerError("invalid_document", "value too deep") from None
    try:
        if fmt == "json":
            text = json.dumps(value, indent=2, allow_nan=False, ensure_ascii=False) + "\n"
        else:
            text = yaml.dump(value, Dumper=_StrictDumper, allow_unicode=True,
                             sort_keys=False, default_flow_style=False)
    except (ValueError, TypeError, yaml.YAMLError, RecursionError):
        raise RikerError("invalid_document", f"value not encodable as {fmt}") from None
    reloaded = strict_load(text, fmt)
    if _canonical(reloaded) != _canonical(value):
        raise RikerError("invalid_document", f"{fmt} round trip mismatch")
    return text.encode("utf-8")


def sha(data: bytes) -> str:
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise RikerError("invalid_input", "bytes required")
    return hashlib.sha256(bytes(data)).hexdigest()


def _read_file(path: Path) -> bytes | None:
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return None
    except OSError:
        raise RikerError("io_error", "path not accessible") from None
    _reject_link(st)
    if stat.S_ISDIR(st.st_mode):
        raise RikerError("not_a_file", "path is a directory")
    if not stat.S_ISREG(st.st_mode):
        raise RikerError("not_a_file", "path is not a regular file")
    try:
        with open(path, "rb") as handle:
            return handle.read()
    except OSError:
        raise RikerError("io_error", "file not readable") from None


def file_hash(root: Any, relative: str) -> str | None:
    data = _read_file(safe_path(root, relative))
    if data is None:
        return None
    return sha(data)


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

def _inspect_refs(node: Any) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            if key in ("$ref", "$dynamicRef"):
                if not isinstance(value, str) or not value.startswith("#"):
                    raise RikerError("invalid_schema", "only local references allowed")
            _inspect_refs(value)
    elif isinstance(node, list):
        for item in node:
            _inspect_refs(item)


def schema(root: Any, name: Any) -> dict:
    if not isinstance(name, str) or not _SCHEMA_NAME.match(name):
        raise RikerError("invalid_schema", "schema name must be a basename ending .schema.json")
    relative = "templates/schemas/" + name
    data = _read_file(safe_path(root, relative))
    if data is None:
        data = _read_file(safe_path(ROOT, relative))
    if data is None:
        raise RikerError("schema_not_found", "schema file absent", 404)
    try:
        loaded = strict_load(data, "json")
    except RikerError:
        raise RikerError("invalid_schema", "schema is not strict JSON") from None
    if not isinstance(loaded, dict):
        raise RikerError("invalid_schema", "schema must be an object")
    try:
        _inspect_refs(loaded)
    except RecursionError:
        raise RikerError("invalid_schema", "schema too deep") from None
    try:
        Draft202012Validator.check_schema(loaded)
    except SchemaError:
        raise RikerError("invalid_schema", "schema does not satisfy draft 2020-12") from None
    return loaded


def validate(root: Any, value: Any, schema_name: str) -> None:
    loaded = schema(root, schema_name)
    try:
        _check_tree(value)
    except RecursionError:
        raise RikerError("validation_failed", "value too deep") from None
    validator = Draft202012Validator(loaded, format_checker=FormatChecker())
    try:
        errors = list(validator.iter_errors(value))
    except RecursionError:
        raise RikerError("validation_failed", "validation recursion limit") from None
    except Exception:
        raise RikerError("invalid_schema", "schema could not be applied") from None
    if not errors:
        return None
    errors.sort(key=lambda e: ([str(p) for p in e.absolute_path], str(e.validator)))
    first = errors[0]
    path = "/".join(str(p) for p in first.absolute_path) or "$"
    raise RikerError("validation_failed", f"{path}: {first.validator}")
