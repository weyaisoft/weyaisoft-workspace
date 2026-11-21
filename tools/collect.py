#!/usr/bin/env python3
"""E-Profiles bounded source collector (experimental, stdlib only).

Emits the common envelope from docs/COLLECTORS.md into
research/collection/<engineer>/<source_id>.jsonl (committed: references, hashes, short titles only)
and stores raw payloads under data/raw/ (gitignored). Cursors live in
research/collection/<engineer>/cursors.json so runs are incremental and idempotent.

Adapters: github-items (search PRs/issues by author), github-actions (one PR/issue's comments,
reviews and inline review comments by one actor), feed (RSS/Atom), page (single HTML page).
Every run has a request budget; HTTP 403/429/5xx back off and retry. Collected content is untrusted
research data: nothing here interprets or follows it.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COLLECTION = ROOT / "research" / "collection"
RAW = ROOT / "data" / "raw"
USER_AGENT = "eprofiles-research-collector/0.1 (+https://github.com/weyaisoft/E-Profiles)"
GITHUB_RIGHTS = ("GitHub ToS; text is the actor's own. Store references, hashes and short quotes "
                 "only; repository licence does not cover discussion text.")


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256(data):
    if isinstance(data, str):
        data = data.encode("utf-8")
    return "sha256:" + hashlib.sha256(data).hexdigest()


class Budget(Exception):
    pass


class Http:
    """Bounded HTTP client: request budget, backoff, robots.txt for non-API web hosts."""

    def __init__(self, max_requests=None, token=None):
        self.max_requests = max_requests
        self.used = 0
        self.token = token
        self.robots = {}
        self.log = []

    def allowed(self, url):
        parts = urllib.parse.urlsplit(url)
        if parts.netloc == "api.github.com":
            return True
        base = f"{parts.scheme}://{parts.netloc}"
        if base not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                status, body, _ = self._raw(base + "/robots.txt")
                rp.parse(body.decode("utf-8", "replace").splitlines() if status == 200 else [])
            except Budget:
                raise
            except Exception:
                rp.parse([])
            self.robots[base] = rp
        return self.robots[base].can_fetch(USER_AGENT, url)

    def _raw(self, url, accept=None):
        if self.max_requests is not None and self.used >= self.max_requests:
            raise Budget(f"request budget of {self.max_requests} exhausted")
        headers = {"User-Agent": USER_AGENT}
        if accept:
            headers["Accept"] = accept
        if self.token and urllib.parse.urlsplit(url).netloc == "api.github.com":
            headers["Authorization"] = "Bearer " + self.token
            headers["X-GitHub-Api-Version"] = "2022-11-28"
        delay = 2.0
        for attempt in range(4):
            self.used += 1
            req = urllib.request.Request(url, headers=headers)
            started = time.monotonic()
            try:
                with urllib.request.urlopen(req, timeout=30) as resp:
                    body = resp.read()
                    self.log.append({"url": url, "status": resp.status,
                                     "ms": round((time.monotonic() - started) * 1000)})
                    return resp.status, body, dict(resp.headers)
            except urllib.error.HTTPError as exc:
                self.log.append({"url": url, "status": exc.code,
                                 "ms": round((time.monotonic() - started) * 1000)})
                retryable = exc.code in (429, 500, 502, 503, 504) or (
                    exc.code == 403 and exc.headers.get("X-RateLimit-Remaining") == "0")
                if not retryable or attempt == 3 or (
                        self.max_requests is not None and self.used >= self.max_requests):
                    return exc.code, exc.read(), dict(exc.headers)
                wait = exc.headers.get("Retry-After")
                reset = exc.headers.get("X-RateLimit-Reset")
                if wait and wait.isdigit():
                    pause = int(wait)
                elif reset and reset.isdigit():
                    pause = max(1, int(reset) - int(time.time()))
                else:
                    pause = delay
                # Rate limits: wait until the server's own reset time (GitHub sends it).
                time.sleep(pause)
                delay *= 2
            except urllib.error.URLError as exc:
                self.log.append({"url": url, "status": None, "error": str(exc.reason)})
                if attempt == 3:
                    raise
                time.sleep(delay)
                delay *= 2

    def get(self, url, accept=None):
        if not self.allowed(url):
            raise PermissionError("robots.txt disallows " + url)
        return self._raw(url, accept)

    def json(self, url):
        status, body, headers = self.get(url, "application/vnd.github+json")
        if status != 200:
            raise RuntimeError(f"HTTP {status} for {url}: {body.decode('utf-8', 'replace')}")
        return json.loads(body), headers


def github_token():
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        return token
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        out = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True,
                             timeout=15, creationflags=flags)
        return out.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


class Store:
    """Append-only envelope log with dedup by (upstream_id, content_hash) and revision numbering."""

    def __init__(self, engineer, source_id):
        sources = json.loads((ROOT / "engineers" / engineer / "sources.json").read_text("utf-8"))
        if source_id not in {s["id"] for s in sources["sources"]}:
            raise ValueError(f"{source_id} is not in engineers/{engineer}/sources.json")
        self.engineer, self.source_id = engineer, source_id
        self.dir = COLLECTION / engineer
        self.path = self.dir / (source_id + ".jsonl")
        self.cursor_path = self.dir / "cursors.json"
        self.latest = {}
        if self.path.exists():
            for line in self.path.read_text("utf-8").splitlines():
                if line.strip():
                    env = json.loads(line)
                    self.latest[env["upstream_id"]] = env
        self.added, self.revised, self.unchanged = 0, 0, 0

    def cursor(self, key):
        if self.cursor_path.exists():
            return json.loads(self.cursor_path.read_text("utf-8")).get(self.source_id, {}).get(key)
        return None

    def set_cursor(self, key, value):
        self.dir.mkdir(parents=True, exist_ok=True)
        data = json.loads(self.cursor_path.read_text("utf-8")) if self.cursor_path.exists() else {}
        data.setdefault(self.source_id, {})[key] = value
        self.cursor_path.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", "utf-8")

    def put(self, *, upstream_id, canonical_url, actor_id, kind, title, event_at, published_at,
            updated_at, rights, raw_bytes, raw_ext, extra=None):
        content_hash = sha256(raw_bytes)
        prior = self.latest.get(upstream_id)
        if prior and prior["content_hash"] == content_hash:
            self.unchanged += 1
            return prior
        raw_dir = RAW / self.source_id
        raw_dir.mkdir(parents=True, exist_ok=True)
        raw_name = content_hash.split(":")[1][:32] + raw_ext
        (raw_dir / raw_name).write_bytes(raw_bytes)
        env = {
            "source_id": self.source_id, "upstream_id": upstream_id, "canonical_url": canonical_url,
            "actor_id": actor_id, "kind": kind, "title": title or None,
            "event_at": event_at, "published_at": published_at, "updated_at": updated_at,
            "collected_at": now(), "revision": (prior["revision"] + 1) if prior else 1,
            "content_hash": content_hash, "rights": rights,
            "payload_pointer": f"data/raw/{self.source_id}/{raw_name}",
            "collection_status": "revised" if prior else "collected",
        }
        if extra:
            env.update(extra)
        self.dir.mkdir(parents=True, exist_ok=True)
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(env, ensure_ascii=False, sort_keys=True) + "\n")
        self.latest[upstream_id] = env
        if prior:
            self.revised += 1
        else:
            self.added += 1
        return env

    def summary(self):
        return {"source_id": self.source_id, "added": self.added, "revised": self.revised,
                "unchanged": self.unchanged, "total_upstream_items": len(self.latest)}


def github_items(a, http, store):
    """Incremental search of PRs/issues authored by one actor in one repo, by updated time."""
    # One cursor per distinct query, so an ad-hoc narrow query never moves the main cursor.
    key = f"github-items|{a.repo}|{a.type}|{a.role}|{a.author}|{a.query or ''}"
    since = a.since or store.cursor(key) or "2000-01-01T00:00:00Z"
    q = f"repo:{a.repo} is:{a.type} {a.role}:{a.author} updated:>={since}"
    if a.query:
        q += " " + a.query
    newest = since
    # GitHub search serves at most 1000 results per query (10 pages of 100; page 11 returns
    # HTTP 422, checked 2026-11-21). The ascending `updated` cursor continues on the next run.
    def full():
        return a.max_items is not None and (
            store.added + store.revised + store.unchanged >= a.max_items)
    for page in range(1, 11):
        params = urllib.parse.urlencode({"q": q, "sort": "updated", "order": "asc",
                                         "per_page": 100, "page": page})
        data, _ = http.json("https://api.github.com/search/issues?" + params)
        items = data.get("items", [])
        for it in items:
            if full():
                break
            raw = json.dumps({k: it.get(k) for k in ("id", "node_id", "number", "title", "body",
                              "state", "created_at", "updated_at", "closed_at", "html_url",
                              "author_association", "labels", "pull_request", "user")},
                             ensure_ascii=False, sort_keys=True).encode("utf-8")
            store.put(upstream_id=f"github:{a.type}:{a.repo}#{it['number']}",
                      canonical_url=it["html_url"],
                      actor_id=f"github:{it['user']['login']}:{it['user']['id']}",
                      kind="github_" + a.type, title=it.get("title"), event_at=it["created_at"],
                      published_at=it["created_at"], updated_at=it["updated_at"],
                      rights=GITHUB_RIGHTS, raw_bytes=raw, raw_ext=".json",
                      extra={"merged_at": (it.get("pull_request") or {}).get("merged_at"),
                             "state": it.get("state"), "comments": it.get("comments")})
            newest = max(newest, it["updated_at"])
        if len(items) < 100 or full():
            break
    if not a.since:
        store.set_cursor(key, newest)
    return {"query": q, "cursor_now": newest, "total_count_hint": data.get("total_count")}


def github_actions(a, http, store):
    """All actions by one actor on one PR/issue: issue comments, reviews, inline review comments."""
    base = f"https://api.github.com/repos/{a.repo}"
    endpoints = [("issue_comment", f"{base}/issues/{a.number}/comments")]
    if a.type == "pr":
        endpoints += [("pr_review", f"{base}/pulls/{a.number}/reviews"),
                      ("pr_review_comment", f"{base}/pulls/{a.number}/comments")]
    counts = {}
    for kind, url in endpoints:
        page_url = url + "?per_page=100"
        while page_url:
            data, headers = http.json(page_url)
            for c in data:
                user = c.get("user") or {}
                if user.get("login", "").lower() != a.actor.lower():
                    continue
                if kind == "pr_review" and not (c.get("body") or "").strip():
                    continue
                created = c.get("created_at") or c.get("submitted_at")
                raw = json.dumps({k: c.get(k) for k in ("id", "node_id", "body", "created_at",
                                  "updated_at", "submitted_at", "state", "html_url", "path",
                                  "line", "original_line", "commit_id", "original_commit_id",
                                  "diff_hunk", "in_reply_to_id", "author_association", "user")},
                                 ensure_ascii=False, sort_keys=True).encode("utf-8")
                store.put(upstream_id=f"github:{kind}:{a.repo}#{a.number}:{c['id']}",
                          canonical_url=c.get("html_url"),
                          actor_id=f"github:{user['login']}:{user['id']}", kind=kind,
                          title=f"{a.repo}#{a.number} {kind}", event_at=created,
                          published_at=created, updated_at=c.get("updated_at") or created,
                          rights=GITHUB_RIGHTS, raw_bytes=raw, raw_ext=".json",
                          extra={"parent": f"github:{a.type}:{a.repo}#{a.number}",
                                 "commit_id": c.get("commit_id"), "path": c.get("path")})
                counts[kind] = counts.get(kind, 0) + 1
            m = re.search(r'<([^>]+)>;\s*rel="next"', headers.get("Link", "") or "")
            page_url = m.group(1) if m else None
    return {"actions_by_actor": counts}


def github_commits(a, http, store):
    """Commits on a repo's default branch (optionally one path), oldest-first cursor by date."""
    base = f"https://api.github.com/repos/{a.repo}"
    key = f"github-commits|{a.repo}|{a.path or ''}"
    since = a.since or store.cursor(key)
    params = {"per_page": 100}
    if since:
        params["since"] = since
    if a.path:
        params["path"] = a.path
    url = f"{base}/commits?" + urllib.parse.urlencode(params)
    newest, seen = since or "", 0
    while url and (a.max_items is None or seen < a.max_items):
        data, headers = http.json(url)
        for c in data:
            if a.max_items is not None and seen >= a.max_items:
                break
            detail, _ = http.json(f"{base}/commits/{c['sha']}")
            author = detail.get("author") or {}
            raw = json.dumps({"sha": detail["sha"], "message": detail["commit"]["message"],
                              "author": detail["commit"]["author"],
                              "committer": detail["commit"]["committer"],
                              "author_login": author.get("login"), "parents": detail.get("parents"),
                              "stats": detail.get("stats"),
                              "files": [{k: f.get(k) for k in ("filename", "status", "additions",
                                         "deletions", "patch")} for f in detail.get("files", [])]},
                             ensure_ascii=False, sort_keys=True).encode("utf-8")
            date = detail["commit"]["author"]["date"]
            store.put(upstream_id=f"github:commit:{a.repo}@{detail['sha']}",
                      canonical_url=detail["html_url"],
                      actor_id=f"github:{author.get('login')}:{author.get('id')}" if author
                      else "git:" + detail["commit"]["author"]["email"],
                      kind="github_commit", title=detail["commit"]["message"].splitlines()[0],
                      event_at=date, published_at=detail["commit"]["committer"]["date"],
                      updated_at=None, rights=GITHUB_RIGHTS, raw_bytes=raw, raw_ext=".json",
                      extra={"sha": detail["sha"],
                             "files": [f["filename"] for f in detail.get("files", [])]})
            newest = max(newest, date)
            seen += 1
        m = re.search(r'<([^>]+)>;\s*rel="next"', headers.get("Link", "") or "")
        url = m.group(1) if m else None
    if not a.since and newest:
        store.set_cursor(key, newest)
    return {"commits_seen": seen, "cursor_now": newest}


def github_files(a, http, store):
    """Snapshot files at an immutable commit (default: current HEAD sha), filtered by glob."""
    import fnmatch
    base = f"https://api.github.com/repos/{a.repo}"
    ref = a.ref
    if not ref:
        head, _ = http.json(f"{base}/commits/HEAD")
        ref = head["sha"]
    tree, _ = http.json(f"{base}/git/trees/{ref}?recursive=1")
    paths = [t["path"] for t in tree["tree"] if t["type"] == "blob"
             and any(fnmatch.fnmatch(t["path"], g) for g in a.glob)]
    for path in paths[:a.max_items] if a.max_items is not None else paths:
        status, body, _ = http.get(f"https://raw.githubusercontent.com/{a.repo}/{ref}/{path}")
        if status != 200:
            raise RuntimeError(f"HTTP {status} for {path}@{ref}")
        store.put(upstream_id=f"github:file:{a.repo}:{path}",
                  canonical_url=f"https://github.com/{a.repo}/blob/{ref}/{path}",
                  actor_id=a.actor, kind="github_file", title=path, event_at=None,
                  published_at=None, updated_at=None,
                  rights=a.rights, raw_bytes=body, raw_ext="." + (path.rsplit(".", 1)[-1] if "." in path else "txt"),
                  extra={"ref": ref, "path": path})
    return {"ref": ref, "files_matched": len(paths)}


def youtube_transcript(a, http, store):
    """Captions YouTube already shows publicly, via the open-source youtube-transcript-api, plus
    video metadata via yt-dlp. No login, no download of audio or video. The owner approved this
    route on 2026-11-21. The video's channel must match the verified channel id, or nothing is
    stored. Raw transcripts stay in data/raw (gitignored); only hashes and short quotes reach Git."""
    try:
        import yt_dlp
        from youtube_transcript_api import YouTubeTranscriptApi
    except ImportError as exc:
        raise RuntimeError("pip install yt-dlp youtube-transcript-api") from exc
    results = []
    for vid in a.video:
        url = f"https://www.youtube.com/watch?v={vid}"
        with yt_dlp.YoutubeDL({"quiet": True, "skip_download": True, "no_warnings": True}) as ydl:
            info = ydl.extract_info(url, download=False)
        http.used += 1
        if info.get("channel_id") != a.channel_id:
            results.append({"video": vid, "skipped": f"channel {info.get('channel_id')} is not "
                                                     f"the verified {a.channel_id}"})
            continue
        fetched = YouTubeTranscriptApi().fetch(vid, languages=["en"])
        http.used += 1
        snippets = [{"text": s.text, "start": s.start, "duration": s.duration}
                    for s in fetched.snippets]
        raw = json.dumps({"video_id": vid, "language": fetched.language_code,
                          "is_generated": fetched.is_generated, "snippets": snippets},
                         ensure_ascii=False, sort_keys=True).encode("utf-8")
        d = info.get("upload_date")
        published = f"{d[:4]}-{d[4:6]}-{d[6:]}" if d else None
        store.put(upstream_id=f"youtube:{vid}", canonical_url=url,
                  actor_id=f"youtube:{a.channel_id}", kind="youtube_transcript",
                  title=info.get("title"), event_at=None, published_at=published, updated_at=None,
                  rights=("YouTube captions shown publicly; fetched with open-source tools for "
                          "research. Store hashes, timestamps and short quotes only."),
                  raw_bytes=raw, raw_ext=".json",
                  extra={"duration_s": info.get("duration"), "is_generated": fetched.is_generated,
                         "caption_language": fetched.language_code})
        results.append({"video": vid, "title": info.get("title"), "published": published,
                        "snippets": len(snippets), "generated": fetched.is_generated})
    return {"videos": results}


def text_of(el, *names):
    for name in names:
        found = el.find(name)
        if found is not None:
            return (found.text or found.get("href") or "").strip()
    return None


def feed(a, http, store):
    status, body, _ = http.get(a.url)
    if status != 200:
        raise RuntimeError(f"HTTP {status} for {a.url}")
    root = ET.fromstring(body)
    atom = "{http://www.w3.org/2005/Atom}"
    items = root.findall("./channel/item") or root.findall(f"./{atom}entry")
    for el in items[:a.max_items] if a.max_items is not None else items:
        link = text_of(el, "link", f"{atom}link")
        guid = text_of(el, "guid", f"{atom}id") or link
        date = text_of(el, "pubDate", f"{atom}published", f"{atom}updated")
        try:
            iso = datetime.strptime(date, "%a, %d %b %Y %H:%M:%S %Z").strftime("%Y-%m-%dT%H:%M:%SZ")
        except (TypeError, ValueError):
            iso = date
        store.put(upstream_id="feed:" + guid, canonical_url=link,
                  actor_id=a.actor, kind="feed_item", title=text_of(el, "title", f"{atom}title"),
                  event_at=None, published_at=iso, updated_at=text_of(el, f"{atom}updated"),
                  rights=a.rights, raw_bytes=ET.tostring(el, encoding="utf-8"), raw_ext=".xml")
    return {"feed_items_seen": len(items)}


def page(a, http, store):
    status, body, headers = http.get(a.url)
    if status != 200:
        raise RuntimeError(f"HTTP {status} for {a.url}")
    html = body.decode("utf-8", "replace")
    title = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    store.put(upstream_id="page:" + a.url, canonical_url=a.url, actor_id=a.actor, kind="web_page",
              title=title.group(1).strip() if title else None, event_at=None,
              published_at=a.published_at, updated_at=headers.get("Last-Modified"),
              rights=a.rights, raw_bytes=body, raw_ext=".html")
    return {"bytes": len(body)}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = p.add_subparsers(dest="adapter", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--engineer", required=True)
    common.add_argument("--source", required=True, help="source id from sources.json")
    common.add_argument("--max-requests", type=int, default=None,
                        help="optional request budget; default: none (server rate limits apply)")
    common.add_argument("--max-items", type=int, default=None,
                        help="optional item budget; default: none")
    gi = sub.add_parser("github-items", parents=[common])
    gi.add_argument("--repo", required=True)
    gi.add_argument("--author", required=True)
    gi.add_argument("--role", choices=("author", "commenter", "involves", "reviewed-by"),
                    default="author", help="actor relation; non-author hits are threads to drill into")
    gi.add_argument("--type", choices=("pr", "issue"), default="pr")
    gi.add_argument("--since", help="override cursor (ISO time)")
    gi.add_argument("--query", help="extra GitHub search qualifiers")
    ga = sub.add_parser("github-actions", parents=[common])
    ga.add_argument("--repo", required=True)
    ga.add_argument("--number", type=int, required=True)
    ga.add_argument("--actor", required=True)
    ga.add_argument("--type", choices=("pr", "issue"), default="pr")
    gc = sub.add_parser("github-commits", parents=[common])
    gc.add_argument("--repo", required=True)
    gc.add_argument("--path")
    gc.add_argument("--since", help="override cursor (ISO time)")
    gf = sub.add_parser("github-files", parents=[common])
    gf.add_argument("--repo", required=True)
    gf.add_argument("--ref", help="commit sha (default: HEAD, resolved to a sha)")
    gf.add_argument("--glob", action="append", required=True)
    gf.add_argument("--actor", required=True, help="who the content is attributed to")
    gf.add_argument("--rights", required=True)
    yt = sub.add_parser("youtube-transcript", parents=[common])
    yt.add_argument("--video", action="append", required=True, help="YouTube video id")
    yt.add_argument("--channel-id", required=True,
                    help="verified channel id; videos from any other channel are skipped")
    for name in ("feed", "page"):
        sp = sub.add_parser(name, parents=[common])
        sp.add_argument("--url", required=True)
        sp.add_argument("--actor", required=True, help="attributed author, e.g. person:lauren-tan")
        sp.add_argument("--rights", required=True)
        if name == "page":
            sp.add_argument("--published-at")
    a = p.parse_args()
    started = time.monotonic()
    try:
        store = Store(a.engineer, a.source)
        token = github_token() if a.adapter.startswith("github") else None
        http = Http(a.max_requests, token)
        fn = {"github-items": github_items, "github-actions": github_actions,
              "github-commits": github_commits, "github-files": github_files,
              "youtube-transcript": youtube_transcript,
              "feed": feed, "page": page}[a.adapter]
        try:
            detail = fn(a, http, store)
            ok, error = True, None
        except Budget as exc:
            detail, ok, error = {}, True, str(exc) + " (partial run; rerun to continue)"
        out = {"ok": ok, "data": {**store.summary(), **detail}, "meta": {
            "adapter": a.adapter, "requests": http.used, "authenticated": bool(token),
            "elapsed_s": round(time.monotonic() - started, 2), "warning": error,
            "http": http.log}}
        print(json.dumps(out, indent=2, ensure_ascii=False))
        return 0
    except (ValueError, RuntimeError, PermissionError, OSError, ET.ParseError) as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
