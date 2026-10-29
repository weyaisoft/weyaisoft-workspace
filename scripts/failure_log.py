#!/usr/bin/env python3
# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013
"""Check packages/cas/failures.yaml, the log of schema gaps and compiler faults found while building CAS.

Usage: python -B scripts/failure_log.py

The log must match templates/schemas/failure-log.schema.json, with unique ids and real dates. A closed entry must
name a test that exists: its file in the repository and a test declared in it, read by the file's language:
- Python (.py): a unittest.TestCase method, `test_name` or `Class.test_name`.
- Rust (.rs): a `#[test]` function by its name, not one marked `#[ignore]`.
- Vitest in JavaScript or TypeScript (.js .mjs .cjs .jsx .ts .tsx): a `test(...)` or `it(...)` call by its title.
A name that appears only in a comment, a string or an ordinary function doesn't count, and any other kind of file
is refused. Stops at the first problem. Requires scripts/requirements.txt.
"""
import ast
from datetime import date
from pathlib import Path
import re
import sys

from validate_traceability import TraceError, load_yaml, require, safe_path, schema_check

LOG = "packages/cas/failures.yaml"
# Rust comments and string literals are blanked before attributes and functions are read.
RUST_HIDDEN = re.compile(r"""\bb?r(#*)".*?"\1|(?:\bb)?"(?:\\.|[^"\\])*"|(?:\bb)?'(?:\\.|[^'\\\n])'|//[^\n]*|/\*""", re.S)
RUST_FN = re.compile(r"((?:#\[[^\]]*\]\s*)+)(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*[(<]")
JS_TOKEN = re.compile(r"""//[^\n]*|/\*.*?\*/|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|[A-Za-z_$][\w$]*|\S""", re.S)
JS_SUFFIXES = {".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"}


def python_tests(text):
    tree = ast.parse(text)
    modules, bases = set(), set()
    for node in tree.body:
        if isinstance(node, ast.Import):
            modules.update(alias.asname or alias.name for alias in node.names if alias.name == "unittest")
        elif isinstance(node, ast.ImportFrom) and node.module == "unittest" and node.level == 0:
            bases.update(alias.asname or alias.name for alias in node.names if alias.name == "TestCase")
    classes = {}
    names = set()
    for node in tree.body:
        if not isinstance(node, ast.ClassDef):
            continue
        parents = [base.id for base in node.bases if isinstance(base, ast.Name) and base.id in classes]
        is_case = any(isinstance(base, ast.Name) and base.id in bases or
                      isinstance(base, ast.Attribute) and base.attr == "TestCase" and
                      isinstance(base.value, ast.Name) and base.value.id in modules for base in node.bases)
        if not is_case and not parents:
            continue
        methods = set().union(*(classes[parent] for parent in parents))
        for item in node.body:
            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                methods.discard(item.name)
                if item.name.startswith("test"):
                    methods.add(item.name)
        classes[node.name] = methods
        for name in methods:
            names |= {name, f"{node.name}.{name}"}
    return names


def rust_tests(text):
    parts = []
    pos = 0
    while match := RUST_HIDDEN.search(text, pos):
        parts.append(text[pos:match.start()])
        pos = match.end()
        if match.group() == "/*":
            depth = 1
            while depth and pos < len(text):
                if text.startswith("/*", pos):
                    depth += 1
                    pos += 2
                elif text.startswith("*/", pos):
                    depth -= 1
                    pos += 2
                else:
                    pos += 1
        parts.append(" ")
    parts.append(text[pos:])
    text = "".join(parts)
    return {name for attributes, name in RUST_FN.findall(text)
            if re.search(r"#\[test\]", attributes) and not re.search(r"#\[ignore\b", attributes)}


def js_tests(text):
    tokens = [token for token in JS_TOKEN.findall(text) if not token.startswith(("//", "/*"))]
    names = set()
    for i, token in enumerate(tokens[:-2]):
        title = tokens[i + 2]
        # test('title', ...) or it("title", ...), not value.test(...), test.skip(...) or a title with ${...} in it.
        if token in ("test", "it") and (i == 0 or tokens[i - 1] != ".") and tokens[i + 1] == "(" \
                and title[0] in "'\"`" and "${" not in title:
            names.add(re.sub(r"\\(.)", r"\1", title[1:-1]))
    return names


def declared_tests(path):
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".py":
        return python_tests(text)
    if path.suffix == ".rs":
        return rust_tests(text)
    if path.suffix in JS_SUFFIXES:
        return js_tests(text)
    raise TraceError("it isn't a test file this check can read (Python, Rust, JavaScript or TypeScript)")


def check(root, text):
    """The number of entries and of closed ones; raises TraceError at the first problem."""
    data = load_yaml(text, LOG)
    # YAML reads an unquoted 2026-10-28 as a date; the schema checks its ISO text.
    failures = data.get("failures") if isinstance(data, dict) else None
    for entry in failures if isinstance(failures, list) else []:
        if isinstance(entry, dict) and isinstance(entry.get("date"), date):
            entry["date"] = entry["date"].isoformat()
    schema_check(root, "failure-log.schema.json", data, LOG)
    seen, closed = set(), 0
    for entry in data["failures"]:
        label = f"{LOG}: {entry['id']}"
        require(entry["id"] not in seen, f"{label}: duplicate id")
        seen.add(entry["id"])
        try:
            date.fromisoformat(entry["date"])
        except ValueError:
            raise TraceError(f"{label}: {entry['date']} is not a real date") from None
        if entry["status"] == "closed":
            closed += 1
            test = entry["test"]
            try:
                source = safe_path(root, test["file"])
            except TraceError as exc:
                raise TraceError(f"{label}: its test file isn't in the repository: {exc}") from None
            try:
                names = declared_tests(source)
            except (TraceError, SyntaxError, UnicodeDecodeError) as exc:
                raise TraceError(f"{label}: can't read the tests in {test['file']}: {exc}") from None
            require(test["name"] in names, f"{label}: {test['file']} declares no test {test['name']}")
    return len(data["failures"]), closed


def main(argv=None):
    if sys.argv[1:] if argv is None else argv:
        print(__doc__)
        return 2
    root = Path(__file__).resolve().parents[1]
    try:
        require((root / LOG).is_file(), f"{LOG} is missing")
        entries, closed = check(root, (root / LOG).read_text(encoding="utf-8"))
    except TraceError as exc:
        print(f"failure_log: {exc}")
        return 1
    print(f"failure_log: {entries} entries, {closed} closed, each closed one naming an existing test")
    return 0


if __name__ == "__main__":
    sys.exit(main())
