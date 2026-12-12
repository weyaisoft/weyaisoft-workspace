import argparse
import hashlib
import json
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator
from referencing import Registry, Resource


RECORD_FILES = (
    "PRD/brainstorm.json", "PRD/prd.json",
    "PRD/architecture.json", "PRD/implementation.json",
)
COMPLETE = {"implemented", "verified"}


def read_json(path, label):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"Cannot read valid {label}") from exc


def validate(validator, value, label):
    error = next(validator.iter_errors(value), None)
    if error:
        location = ".".join(str(part) for part in error.absolute_path) or "root"
        raise ValueError(f"Invalid {label} at {location}")


class ProgressStore:
    def __init__(self, root):
        self.root = Path(root).resolve()
        schema_root = self.root / "templates/schemas"
        self.schema = read_json(schema_root / "live-progress.schema.json", "progress schema")
        visual = read_json(schema_root / "harness-graph.schema.json", "visual schema")
        planning = read_json(schema_root / "planning.schema.json", "planning schema")
        for schema in (self.schema, visual, planning):
            Draft202012Validator.check_schema(schema)
        registry = Registry().with_resource(visual["$id"], Resource.from_contents(visual))
        registry = registry.with_resource(self.schema["$id"], Resource.from_contents(self.schema))
        self.definition_validator = Draft202012Validator(
            {"$ref": self.schema["$id"] + "#/$defs/definition"}, registry=registry)
        self.snapshot_validator = Draft202012Validator(
            {"$ref": self.schema["$id"] + "#/$defs/snapshot"}, registry=registry)
        self.planning_validator = Draft202012Validator(planning)

    def renderer(self):
        return (self.root / "docs/progress/index.html").read_text(encoding="utf-8")

    def snapshot(self):
        definition = read_json(self.root / "docs/progress/graph.json", "graph definition")
        validate(self.definition_validator, definition, "graph definition")
        records = {}
        documents = []
        for name in RECORD_FILES:
            document = read_json(self.root / name, "planning record")
            validate(self.planning_validator, document, "planning record")
            documents.append({"id": document["id"], "revision": document["revision"]})
            for item in document["items"]:
                if item["id"] in records:
                    raise ValueError("Duplicate planning record identity")
                records[item["id"]] = item
        identities = {node["id"] for node in definition["nodes"]}
        positions = {(node["column"], node["row"]) for node in definition["nodes"]}
        if len(identities) != len(definition["nodes"]) or len(positions) != len(identities):
            raise ValueError("Duplicate graph identity or position")
        if any(edge["from"] not in identities or edge["to"] not in identities
               for edge in definition["edges"]):
            raise ValueError("Graph connector has an unknown endpoint")
        nodes = []
        for node in definition["nodes"]:
            sources = []
            states = []
            if set(node["work_refs"]) & set(node["design_refs"]):
                raise ValueError("A record cannot be both work and design for one node")
            for role, refs in (("work", node["work_refs"]), ("design", node["design_refs"])):
                for record_id in refs:
                    if record_id not in records:
                        raise ValueError(f"Unknown source record {record_id}")
                    item = records[record_id]
                    evidence = [entry["path"] for entry in item["evidence"]
                                if entry["result"] == "pass"]
                    if role == "work":
                        if not record_id.startswith("IMP-"):
                            raise ValueError(f"Non-implementation work source {record_id}")
                        if item["status"] in COMPLETE:
                            if not evidence:
                                raise ValueError(f"Completed work lacks evidence: {record_id}")
                            for relative in evidence:
                                path = (self.root / relative).resolve()
                                if not path.is_relative_to(self.root) or not path.is_file():
                                    raise ValueError(f"Unavailable work evidence: {record_id}")
                        if item["status"] != "retired":
                            states.append(item["status"])
                    sources.append({
                        "id": record_id, "revision": item["revision"],
                        "status": item["status"], "role": role,
                        "evidence_paths": evidence,
                    })
            status = "not_started"
            if states and all(state in COMPLETE for state in states):
                status = "implemented"
            elif any(state in COMPLETE for state in states):
                status = "in_progress"
            nodes.append({
                **{key: value for key, value in node.items()
                   if key not in ("work_refs", "design_refs")},
                "status": status, "sources": sources,
            })
        renderer_digest = hashlib.sha256(self.renderer().encode()).hexdigest()
        content = {
            "schema_version": 2, "purpose": "live_progress",
            "version_id": definition["version_id"], "title": definition["title"],
            "refresh_interval_ms": definition["refresh_interval_ms"],
            "renderer_digest": renderer_digest,
            "source_documents": documents, "nodes": nodes, "edges": definition["edges"],
        }
        digest = hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()
        result = {
            **content, "revision_digest": digest,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }
        validate(self.snapshot_validator, result, "projected progress")
        return result


def handler_for(store):
    class Handler(BaseHTTPRequestHandler):
        def send(self, status, content, media_type):
            self.send_response(status)
            self.send_header("Content-Type", media_type)
            self.send_header("Cache-Control", "no-store, max-age=0")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self):
            route = urlsplit(self.path).path
            try:
                if route in ("/", "/index.html", "/REQ-0014.html"):
                    page = store.renderer()
                    digest = hashlib.sha256(page.encode()).hexdigest()
                    self.send(200, page.replace("__RENDERER_DIGEST__", digest).encode(),
                              "text/html; charset=utf-8")
                elif route == "/progress.json":
                    self.send(200, json.dumps(store.snapshot()).encode(), "application/json")
                elif route == "/schema.json":
                    self.send(200, json.dumps(store.schema).encode(), "application/schema+json")
                elif route == "/favicon.ico":
                    self.send(204, b"", "image/x-icon")
                else:
                    self.send(404, b"Not found", "text/plain; charset=utf-8")
            except (ValueError, OSError):
                self.send(503, b'{"error":"Progress data unavailable; check source records and graph definition."}',
                          "application/json")

        def log_message(self, format, *args):
            pass

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--port", type=int, default=18765)
    args = parser.parse_args()
    store = ProgressStore(args.root)
    store.snapshot()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(store))
    print(f"Live progress: http://localhost:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
