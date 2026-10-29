#!/usr/bin/env python3
# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013
"""Check packages/cas/failures.yaml, the log of schema gaps and compiler faults found while building CAS.

Usage: python -B scripts/failure_log.py [--release]

The log must match templates/schemas/failure-log.schema.json, with unique ids and real dates. A closed entry must
name a test that exists: its file in the repository and a test declared in it, read by the file's language:
- Python (.py): a synchronous unittest.TestCase method, `test_name` or `Class.test_name`.
- Rust (.rs): a `#[test]` function by its name, not one marked `#[ignore]`.
- Vitest in JavaScript or TypeScript (.js .mjs .cjs .jsx .ts .tsx): a `test(...)` or `it(...)` call by its title.
A name that appears only in a comment, a string or an ordinary function doesn't count, and any other kind of file
is refused. --release also refuses open entries and runs each closed entry's named test. Stops at the first problem.
Requires scripts/requirements.txt.
"""
import ast
from datetime import date
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tomllib

from validate_traceability import TraceError, load_yaml, require, safe_path, schema_check

LOG = "packages/cas/failures.yaml"
# Rust comments and string literals are blanked before attributes and functions are read.
RUST_HIDDEN = re.compile(r"""\bb?r(#*)".*?"\1|(?:\bb)?"(?:\\.|[^"\\])*"|(?:\bb)?'(?:\\.|[^'\\\n])'|//[^\n]*|/\*""", re.S)
RUST_FN = re.compile(r"((?:#\[[^\]]*\]\s*)+)(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*[(<]")
JS_TOKEN = re.compile(r"""//[^\n]*|/\*.*?\*/|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|[A-Za-z_$][\w$]*|\S""", re.S)
JS_SUFFIXES = {".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"}
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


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
                if isinstance(item, ast.FunctionDef) and item.name.startswith("test"):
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
    names = []
    for i, token in enumerate(tokens[:-2]):
        title = tokens[i + 2]
        # test('title', ...) or it("title", ...), not value.test(...), test.skip(...) or a title with ${...} in it.
        if token in ("test", "it") and (i == 0 or tokens[i - 1] != ".") and tokens[i + 1] == "(" \
                and title[0] in "'\"`" and "${" not in title:
            names.append(re.sub(r"\\(.)", r"\1", title[1:-1]))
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
            if source.suffix in JS_SUFFIXES:
                require(names.count(test["name"]) == 1, f"{label}: {test['file']} declares multiple tests {test['name']}")
    return len(data["failures"]), closed


def test_command(root, test):
    """The exact file-scoped runner and working directory for a declared test."""
    path = safe_path(root, test["file"])
    name = test["name"]
    if path.suffix == ".py":
        names = python_tests(path.read_text(encoding="utf-8"))
        qualified = [n for n in names if "." in n and (n == name or n.endswith("." + name))]
        require(len(qualified) == 1, f"{test['file']}: test {name} must identify one TestCase method")
        parts = path.relative_to(root).with_suffix("").parts
        require(all(p.isidentifier() for p in parts), f"{test['file']}: not an importable Python module")
        return [sys.executable, "-B", "-m", "unittest", ".".join((*parts, qualified[0]))], root, "python"
    if path.suffix == ".rs":
        crate = next((p for p in path.parents if (p / "Cargo.toml").is_file()), None)
        require(crate is not None and (crate == root or root in crate.parents), f"{test['file']}: no crate manifest")
        try:
            with (crate / "Cargo.toml").open("rb") as source:
                package = tomllib.load(source).get("package", {}).get("name")
        except (OSError, tomllib.TOMLDecodeError) as exc:
            raise TraceError(f"{test['file']}: can't read crate manifest: {exc}") from None
        require(isinstance(package, str) and package, f"{test['file']}: manifest has no package name")
        relative = path.relative_to(crate)
        if len(relative.parts) >= 2 and relative.parts[0] == "tests":
            target = ["--test", relative.parts[1] if len(relative.parts) > 2 else path.stem]
        elif relative.as_posix() == "src/main.rs":
            target = ["--bin", package]
        elif len(relative.parts) == 3 and relative.parts[:2] == ("src", "bin"):
            target = ["--bin", path.stem]
        elif relative.parts[0] == "src":
            target = ["--lib"]
        else:
            raise TraceError(f"{test['file']}: unsupported Rust test target")
        return ["cargo", "test", "--offline", "--manifest-path", str(crate / "Cargo.toml"), *target, name, "--", "--exact"], root, "rust"
    if path.suffix in JS_SUFFIXES:
        app = root / "app"
        require(app in path.parents, f"{test['file']}: Vitest file must be under app/")
        # Invoke npx's Node entry point on Windows: a .cmd shim would need a shell for user-supplied titles.
        if os.name == "nt":
            npx = shutil.which("npx")
            require(npx is not None, "npx is not installed")
            launcher = ["node", str(Path(npx).parent / "node_modules/npm/bin/npx-cli.js")]
        else:
            launcher = ["npx"]
        return [*launcher, "--no-install", "vitest", "run", "--configLoader", "runner", "--bail", "1", "--reporter=json",
                path.relative_to(app).as_posix(), "-t", r"(?:^| )" + re.escape(name) + r"$"], app, "vitest"
    raise TraceError(f"{test['file']}: unsupported test file")


def rust_test_name(root, test, command, listing):
    """Resolve an exact libtest name from the selected target's listing."""
    path = safe_path(root, test["file"])
    crate = Path(command[command.index("--manifest-path") + 1]).parent
    relative = path.relative_to(crate)
    parts = list(relative.parts)
    if parts[0] == "tests":
        module = parts[2:] if len(parts) > 2 else []
    elif parts[:2] == ["src", "bin"] or relative.as_posix() in ("src/lib.rs", "src/main.rs"):
        module = []
    else:
        module = parts[1:]
    if module:
        module[-1] = Path(module[-1]).stem
        if module[-1] == "mod":
            module.pop()
    prefix = "::".join(module)
    matches = {line.removesuffix(": test") for line in listing.splitlines() if line.endswith(": test")}
    matches = sorted(name for name in matches if name.split("::")[-1] == test["name"] and
                     (not prefix or name.startswith(prefix + "::")))
    require(len(matches) == 1, f"{test['file']}: test {test['name']} must resolve to exactly one Rust test")
    return matches[0]


def release(root, text):
    entries, _ = check(root, text)
    data = load_yaml(text, LOG)
    for entry in data["failures"]:
        require(entry["status"] == "closed", f"{LOG}: {entry['id']}: entry is still open")
    for entry in data["failures"]:
        label = f"{LOG}: {entry['id']}"
        try:
            command, cwd, runner = test_command(root, entry["test"])
            if runner == "vitest":
                require((root / "app/node_modules/vitest/vitest.mjs").is_file(), "app: vendored Vitest is not installed")
            print(f"{label}: running {entry['test']['file']} :: {entry['test']['name']}", flush=True)
            if runner == "rust":
                listing = subprocess.run([*command[:-3], "--", "--list"], cwd=cwd, capture_output=True, text=True,
                                         encoding="utf-8", errors="replace", creationflags=HIDDEN)
                require(listing.returncode == 0, f"cannot list Rust tests: {listing.stderr.strip()}")
                command[-3] = rust_test_name(root, entry["test"], command, listing.stdout)
            result = subprocess.run(command, cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                                    errors="replace", creationflags=HIDDEN,
                                    env={**os.environ, "npm_config_offline": "true"})
        except (OSError, TraceError, SyntaxError, UnicodeDecodeError) as exc:
            raise TraceError(f"{label}: cannot run test: {exc}") from None
        output = result.stdout + "\n" + result.stderr
        passed = result.returncode == 0
        if runner == "python":
            passed = (passed and bool(re.search(r"Ran 1 test\b", output)) and "skipped=" not in output
                      and "expected failures=" not in output and "errors=" not in output
                      and not re.search(r"coroutine\b.*\bwas never awaited\b", output, re.IGNORECASE))
        elif runner == "rust":
            passed = (passed and bool(re.search(r"test result: ok\. 1 passed; 0 failed; 0 ignored;", output))
                      and bool(re.search(r"^test " + re.escape(command[-3]) + r" \.\.\. ok\s*$", output, re.MULTILINE)))
        else:
            try:
                import json
                summary = json.loads(result.stdout)
                target = safe_path(root, entry["test"]["file"])
                assertions = [assertion for suite in summary["testResults"] for assertion in suite["assertionResults"]]
                matches = [assertion for suite in summary["testResults"]
                           if (cwd / suite["name"]).resolve() == target
                           for assertion in suite["assertionResults"]
                           if assertion["title"] == entry["test"]["name"]]
                ran = [assertion for assertion in assertions if assertion["status"] not in ("pending", "skipped", "todo")]
                passed = passed and len(ran) == 1 and len(matches) == 1 and matches[0]["status"] == "passed"
            except (ValueError, AttributeError, KeyError, TypeError):
                passed = False
        if not passed:
            print(output.strip())
            raise TraceError(f"{label}: test failed, was skipped, or did not run exactly once")
        print(f"{label}: PASS")
    print(f"failure_log: release passed: {entries} entries")


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    if args not in ([], ["--release"]):
        print(__doc__)
        return 2
    root = Path(__file__).resolve().parents[1]
    try:
        require((root / LOG).is_file(), f"{LOG} is missing")
        text = (root / LOG).read_text(encoding="utf-8")
        if args:
            release(root, text)
            return 0
        entries, closed = check(root, text)
    except TraceError as exc:
        print(f"failure_log: {exc}")
        return 1
    print(f"failure_log: {entries} entries, {closed} closed, each closed one naming an existing test")
    return 0


if __name__ == "__main__":
    sys.exit(main())
