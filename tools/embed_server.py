#!/usr/bin/env python3
"""Dense retrieval service for tools/eprofiles.py (E9: BAAI/bge-m3 beat lexical retrieval on the
blind set and rejected all off-domain queries; see research/EXPERIMENTS.md).

Runs on the Ubuntu PC (heavy compute and servers live there). Stdlib HTTP + sentence-transformers.

  POST /search  {"corpus_id": "<sha256>", "docs": [{"id", "text"}] (only when asked), "query": str}
      -> {"model", "revision", "scores": {"<id>": cosine, ...}}
         or HTTP 409 {"need_docs": true} when the corpus is not cached yet.
  GET  /health  -> {"model", "revision", "corpora_cached": n}

Document embeddings are cached per document text (sha256) under ~/.cache/eprofiles-embed/, so a
changed corpus re-embeds only new or edited documents (a full build took 9-13 minutes for ~730-820
records on 16 CPU cores). Each corpus is also cached as a matrix; a query costs one query embedding
plus a matrix product. Requests must carry `Authorization: Bearer <token>` when a
token file is configured. Bind to the Tailscale address, never a public interface.

  python embed_server.py --host 100.64.0.26 --port 8865 --token-file ~/.config/eprofiles/embed.token
"""
import argparse
import hashlib
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from sentence_transformers import SentenceTransformer

MODEL_ID = "BAAI/bge-m3"
REVISION = "5617a9f61b028005a4858fdac845db406aefb181"  # pinned: the revision measured in E9
CACHE = Path.home() / ".cache" / "eprofiles-embed"


class Index:
    def __init__(self):
        self.model = SentenceTransformer(MODEL_ID, revision=REVISION, device="cpu")
        self.model.max_seq_length = 1024
        self.corpora = {}
        self.docs = None
        self.last_build = None
        self.lock = threading.Lock()

    def _path(self, corpus_id):
        return CACHE / f"{REVISION[:12]}-{corpus_id[:32]}.npz"

    def get(self, corpus_id):
        if corpus_id in self.corpora:
            return self.corpora[corpus_id]
        path = self._path(corpus_id)
        if path.exists():
            data = np.load(path, allow_pickle=False)
            self.corpora[corpus_id] = (list(data["ids"]), data["emb"])
            return self.corpora[corpus_id]
        return None

    def _doc_cache(self):
        """Embeddings keyed by sha256(text), so a changed corpus re-embeds only changed docs."""
        if self.docs is None:
            self.docs = {}
            path = CACHE / f"docs-{REVISION[:12]}.npz"
            if path.exists():
                data = np.load(path, allow_pickle=False)
                self.docs = dict(zip(data["keys"].tolist(), data["emb"]))
        return self.docs

    def _save_doc_cache(self):
        CACHE.mkdir(parents=True, exist_ok=True)
        keys = list(self.docs)
        np.savez(CACHE / f"docs-{REVISION[:12]}.npz", keys=np.array(keys),
                 emb=np.stack([self.docs[k] for k in keys]).astype(np.float32))

    def build(self, corpus_id, docs):
        text = "\n".join(d["id"] + "\t" + d["text"] for d in docs)
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != corpus_id:
            raise ValueError("corpus_id does not match the documents sent")
        with self.lock:
            if self.get(corpus_id) is None:
                cache = self._doc_cache()
                keys = [hashlib.sha256(d["text"].encode("utf-8")).hexdigest() for d in docs]
                todo = sorted({k: d["text"] for k, d in zip(keys, docs) if k not in cache}.items())
                if todo:
                    new = self.model.encode([t for _, t in todo], batch_size=16,
                                            normalize_embeddings=True, convert_to_numpy=True)
                    cache.update({k: v.astype(np.float32) for (k, _), v in zip(todo, new)})
                    self._save_doc_cache()
                self.last_build = {"docs": len(docs), "embedded": len(todo)}
                emb = np.stack([cache[k] for k in keys])
                ids = [d["id"] for d in docs]
                CACHE.mkdir(parents=True, exist_ok=True)
                np.savez(self._path(corpus_id), ids=np.array(ids), emb=emb.astype(np.float32))
                self.corpora[corpus_id] = (ids, emb.astype(np.float32))
        return self.corpora[corpus_id]

    def search(self, corpus_id, query):
        ids, emb = self.corpora[corpus_id]
        q = self.model.encode([query], normalize_embeddings=True, convert_to_numpy=True)[0]
        scores = emb @ q.astype(np.float32)
        return {i: round(float(s), 4) for i, s in zip(ids, scores)}


def make_handler(index, token):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code, obj):
            body = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorised(self):
            return not token or self.headers.get("Authorization") == "Bearer " + token

        def do_GET(self):
            if not self._authorised():
                return self._send(401, {"error": "unauthorised"})
            if self.path == "/health":
                return self._send(200, {"model": MODEL_ID, "revision": REVISION,
                                        "corpora_cached": len(index.corpora),
                                        "docs_cached": len(index.docs or {}),
                                        "last_build": index.last_build})
            self._send(404, {"error": "not found"})

        def do_POST(self):
            if not self._authorised():
                return self._send(401, {"error": "unauthorised"})
            if self.path != "/search":
                return self._send(404, {"error": "not found"})
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                cid = req["corpus_id"]
                if index.get(cid) is None:
                    if not req.get("docs"):
                        return self._send(409, {"need_docs": True})
                    index.build(cid, req["docs"])
                self._send(200, {"model": MODEL_ID, "revision": REVISION,
                                 "scores": index.search(cid, req["query"])})
            except (KeyError, ValueError, json.JSONDecodeError) as exc:
                self._send(400, {"error": str(exc)})

        def log_message(self, fmt, *args):  # quiet; systemd journal gets errors only
            pass

    return Handler


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--host", default="127.0.0.1")
    a.add_argument("--port", type=int, default=8865)
    a.add_argument("--token-file")
    args = a.parse_args()
    token = Path(os.path.expanduser(args.token_file)).read_text().strip() if args.token_file else None
    index = Index()
    ThreadingHTTPServer((args.host, args.port), make_handler(index, token)).serve_forever()


if __name__ == "__main__":
    main()
