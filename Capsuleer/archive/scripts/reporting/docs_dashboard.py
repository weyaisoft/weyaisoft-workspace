#!/usr/bin/env python3
# trace: BRN-0042 REQ-0053 ARC-0025 IMP-0029
"""Serve the read-only project dashboard on loopback; see docs/dashboard/README.md.

Uses the validation environment's PyYAML. Reads planning and tracking files only;
never executes checks, modifies records, opens a browser or starts child processes.
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timezone
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path, PurePosixPath
import stat
import threading
from urllib.parse import parse_qs, urlsplit

import yaml

ROOT = Path(__file__).resolve().parents[1]
PLANNING = {
    "PRD/brainstorm.yaml": "Ideas",
    "PRD/prd.yaml": "Requirements",
    "PRD/architecture.yaml": "Architecture",
    "PRD/implementation.yaml": "Delivery & tests",
}
RECORDS = {
    "memory.yaml": ("active_tasks", "open_questions"),
    "decisions.yaml": ("decisions",),
    "patterns.yaml": ("patterns",),
    "changelog.yaml": ("entries",),
    "packages/cas/failures.yaml": ("failures",),
    "PRD/traceability.yaml": ("files",),
}
FIXED_DOCS = {"README.md", "AGENTS.md", "CLAUDE.md", *PLANNING, *RECORDS}
ASSETS = {"/": ("index.html", "text/html"), "/index.html": ("index.html", "text/html"),
          "/dashboard.css": ("dashboard.css", "text/css"),
          "/dashboard.js": ("dashboard.js", "text/javascript")}


class RecordLoader(yaml.SafeLoader):
    pass


def unique_mapping(loader, node, deep=False):
    mapping = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if not isinstance(key, str):
            raise ValueError("Record keys must be strings")
        if key in mapping:
            raise ValueError(f"Duplicate key: {key}")
        mapping[key] = loader.construct_object(value_node, deep=deep)
    return mapping


RecordLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)


def json_value(value, ancestors=None):
    """Dates have an unambiguous representation; recursive YAML aliases are refused."""
    ancestors = ancestors or set()
    if isinstance(value, (dict, list)):
        if id(value) in ancestors:
            raise ValueError("Recursive YAML aliases are not supported")
        ancestors = ancestors | {id(value)}
        if isinstance(value, dict):
            return {key: json_value(child, ancestors) for key, child in value.items()}
        return [json_value(child, ancestors) for child in value]
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if value is None or isinstance(value, (str, bool, int, float)):
        return value
    raise ValueError("Unsupported YAML value")


class Repository:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.cache = {}
        self.lock = threading.Lock()

    def path(self, name):
        parts = PurePosixPath(name)
        if not name or "\\" in name or parts.is_absolute() or ".." in parts.parts:
            raise ValueError("Invalid source path")
        target = self.root.joinpath(*parts.parts)
        if not target.resolve().is_relative_to(self.root):
            raise ValueError("Source leaves the repository")
        # Do not expose symlinked/junctioned content, including links within the repo.
        current = target
        while current != self.root:
            reparse = getattr(current.lstat(), "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
            if current.is_symlink() or reparse:
                raise ValueError("Linked sources are not exposed")
            current = current.parent
        return target

    def read(self, name, structured=False):
        path = self.path(name)
        stat = path.stat()
        signature = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size, structured)
        cached = self.cache.get(name)
        if cached and cached[0] == signature:
            return cached[1]
        raw = path.read_bytes()
        text = raw.decode("utf-8-sig")
        result = {"path": name, "text": text, "digest": hashlib.sha256(raw).hexdigest(),
                  "modified": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
                  "bytes": len(raw)}
        if structured:
            parsed = json_value(yaml.load(text, Loader=RecordLoader))
            if not isinstance(parsed, dict):
                raise ValueError("Expected a YAML mapping")
            json.dumps(parsed, allow_nan=False)
            result["data"] = parsed
        self.cache[name] = (signature, result)
        return result

    @staticmethod
    def rows(data, field):
        value = data.get(field)
        if not isinstance(value, list) or not all(isinstance(row, dict) for row in value):
            raise ValueError(f"Expected {field} to be a list of records")
        for row in value:
            if "status" in row and not isinstance(row["status"], str):
                raise ValueError(f"{field}: status must be a string")
            if field in {"active_tasks", "items"} and not isinstance(row.get("id"), str):
                raise ValueError(f"{field}: records need a string id")
            for key in {"links", "history", "evidence", "blockers", "references"} & row.keys():
                if not isinstance(row[key], list):
                    raise ValueError(f"{field}: {key} must be a list")
            for key in {"links", "references"} & row.keys():
                if any(not isinstance(link, dict) or not isinstance(link.get("id"), str) for link in row[key]):
                    raise ValueError(f"{field}: {key} entries need a string id")
        return value

    def inventory(self, file_map):
        names = set(FIXED_DOCS)
        prd = self.root / "PRD"
        if prd.is_dir():
            names.update(p.relative_to(self.root).as_posix() for p in prd.rglob("*") if p.is_file())
        for entry in file_map:
            name = entry.get("path", "")
            if not isinstance(name, str):
                continue
            parts = PurePosixPath(name).parts
            if name.endswith(".md") and not any(p.startswith(".") or p in {"vendor", "node_modules", "temp"}
                                                  for p in parts):
                names.add(name)
        return sorted(names)

    def snapshot(self):
        with self.lock:
            sources, errors, documents, items = [], [], [], []
            collections, memory, file_map = {}, {}, []
            for name in [*PLANNING, *RECORDS]:
                try:
                    source = self.read(name, structured=True)
                    data = source["data"]
                    if name in PLANNING:
                        rows = self.rows(data, "items")
                        if any(not isinstance(row.get("id"), str) or not isinstance(row.get("status"), str)
                               or not isinstance(row.get("title"), str) for row in rows):
                            raise ValueError("Planning items need string id, title and status fields")
                        items.extend({**row, "source": name, "stage": row["id"].split("-")[0]} for row in rows)
                    else:
                        found = {field: self.rows(data, field) for field in RECORDS[name]}
                        collections.update(found)
                        if name == "memory.yaml":
                            memory = {key: value for key, value in data.items() if key != "active_tasks"}
                        if name == "PRD/traceability.yaml":
                            file_map = found["files"]
                    sources.append({k: source[k] for k in ("path", "digest", "modified")})
                except (OSError, ValueError, yaml.YAMLError, RecursionError) as exc:
                    errors.append({"path": name, "message": self.error_message(exc)})
            for name in self.inventory(file_map):
                try:
                    path = self.path(name)
                    stat = path.stat()
                    readable = path.suffix.lower() in {".md", ".yaml", ".yml", ".csv", ".txt", ".json"}
                    documents.append({"path": name, "title": path.stem.replace("-", " "),
                                      "bytes": stat.st_size, "readable": readable,
                                      "modified": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat()})
                except (OSError, ValueError):
                    if name not in {e["path"] for e in errors}:
                        errors.append({"path": name, "message": "Source is missing or not a regular repository file"})
            # The fingerprint covers document edits too; source timestamps are never a claim of verification.
            payload = {"items": items, "collections": collections, "memory": memory,
                       "documents": documents, "sources": sources, "errors": errors}
            fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
            return {**payload, "fingerprint": fingerprint}

    @staticmethod
    def error_message(exc):
        if isinstance(exc, FileNotFoundError):
            return "Source file is missing"
        if isinstance(exc, yaml.YAMLError):
            mark = getattr(exc, "problem_mark", None)
            return f"Invalid YAML at line {mark.line + 1}" if mark else "Invalid YAML"
        if isinstance(exc, UnicodeError):
            return "Source must be UTF-8"
        if isinstance(exc, OSError):
            return "Source could not be read"
        if isinstance(exc, RecursionError):
            return "Source is nested too deeply"
        return str(exc)

    def document(self, name):
        snapshot = self.snapshot()
        allowed = {d["path"] for d in snapshot["documents"] if d["readable"]}
        if name not in allowed:
            raise ValueError("Source is not an allowed document")
        with self.lock:
            return self.read(name)


def make_handler(repository):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def reply(self, status, content, mime="application/json"):
            body = content if isinstance(content, bytes) else json.dumps(content, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", f"{mime}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; "
                             "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            port = self.server.server_port
            hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
            host = self.headers.get("Host", "")
            origin = self.headers.get("Origin")
            if host not in hosts or (origin and origin != f"http://{host}"):
                self.reply(403, {"error": "Only same-origin loopback requests are allowed"})
                return
            url = urlsplit(self.path)
            if url.path in ASSETS:
                name, mime = ASSETS[url.path]
                try:
                    self.reply(200, (ROOT / "docs" / "dashboard" / name).read_bytes(), mime)
                except OSError:
                    self.reply(500, {"error": "Dashboard assets are missing"})
            elif url.path == "/api/snapshot":
                self.reply(200, repository.snapshot())
            elif url.path == "/api/document":
                names = parse_qs(url.query).get("path", [])
                if len(names) != 1:
                    self.reply(400, {"error": "Supply one document path"})
                    return
                try:
                    self.reply(200, repository.document(names[0]))
                except (OSError, ValueError, yaml.YAMLError, RecursionError) as exc:
                    self.reply(404, {"error": repository.error_message(exc)})
            elif url.path == "/favicon.ico":
                self.reply(204, b"", "image/x-icon")
            else:
                self.reply(404, {"error": "Not found"})
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository to read (defaults to this checkout)")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(Repository(args.root)))
    print(f"Capsuleer project dashboard: http://127.0.0.1:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
