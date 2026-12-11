#!/usr/bin/env python3
"""E-Profiles bounded source collector (experimental, stdlib only).

Emits the common envelope from docs/COLLECTORS.md into
research/collection/<engineer>/<source_id>.jsonl (committed: references, hashes, short titles only)
and stores raw payloads under data/raw/ (gitignored). Cursors live in
research/collection/<engineer>/cursors.json so runs are incremental and idempotent.

Adapters: github-items (search PRs/issues by author), github-actions (one PR/issue's comments,
reviews and inline review comments by one actor), feed (RSS/Atom), page (single HTML page),
lore (public-inbox Atom search plus each hit's raw RFC822 message), nntp-message (single
messages by Message-ID over NNTP; no group listing or scans).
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
API_HOSTS = {"api.github.com", "api.x.com"}
X_RIGHTS = ("X Developer Agreement; text is the account holder's own. Store references, hashes "
            "and short quotes; raw payloads stay local (data/raw is gitignored).")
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

    def __init__(self, max_requests=None, token=None, x_token=None):
        self.max_requests = max_requests
        self.used = 0
        self.token = token
        self.x_token = x_token
        self.robots = {}
        self.last_request = {}
        self.log = []

    def allowed(self, url):
        parts = urllib.parse.urlsplit(url)
        if parts.netloc in API_HOSTS:  # authenticated APIs, not crawled web pages
            return True
        base = f"{parts.scheme}://{parts.netloc}"
        if base not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                status, body, _ = self._raw(base + "/robots.txt")
                self.last_request[parts.netloc] = time.monotonic()  # robots.txt counts too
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
        host = urllib.parse.urlsplit(url).netloc
        if self.token and host == "api.github.com":
            headers["Authorization"] = "Bearer " + self.token
            headers["X-GitHub-Api-Version"] = "2022-11-28"
        elif self.x_token and host == "api.x.com":
            headers["Authorization"] = "Bearer " + self.x_token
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
        parts = urllib.parse.urlsplit(url)
        rp = self.robots.get(f"{parts.scheme}://{parts.netloc}")
        delay = rp.crawl_delay(USER_AGENT) if rp else None
        if delay:  # honour the site's Crawl-delay between our requests to that host
            last = self.last_request.get(parts.netloc)
            if last is not None:
                time.sleep(max(0.0, float(delay) - (time.monotonic() - last)))
        try:
            return self._raw(url, accept)
        finally:
            self.last_request[parts.netloc] = time.monotonic()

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

    def __init__(self, engineer, source_id, subject="engineers"):
        """subject: "engineers" (engineers/<id>) or "papers" (papers/<id>, collected into
        research/collection/papers/<id>)."""
        sources = json.loads((ROOT / subject / engineer / "sources.json").read_text("utf-8"))
        if source_id not in {s["id"] for s in sources["sources"]}:
            raise ValueError(f"{source_id} is not in {subject}/{engineer}/sources.json")
        self.engineer, self.source_id = engineer, source_id
        self.dir = COLLECTION / engineer if subject == "engineers" else COLLECTION / subject / engineer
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


ATOM = "{http://www.w3.org/2005/Atom}"
LORE_RIGHTS = ("Public mailing-list archive (public-inbox); text is each sender's own. Store "
               "references, hashes and short quotes only; quoted ('>') lines are other people's.")


def lore_entries(atom_bytes):
    """Parse a public-inbox Atom search page into [{url, updated, title, author_email}]."""
    root = ET.fromstring(atom_bytes)
    out = []
    for el in root.findall(f"{ATOM}entry"):
        link = el.find(f"{ATOM}link")
        author = el.find(f"{ATOM}author/{ATOM}email")
        out.append({"url": link.get("href") if link is not None else None,
                    "updated": text_of(el, f"{ATOM}updated"),
                    "title": text_of(el, f"{ATOM}title"),
                    "author_email": (author.text or "").strip().lower() if author is not None
                    else None})
    return [e for e in out if e["url"]]


def parse_rfc822(raw_bytes):
    """Headers needed for the envelope from one raw message (public-inbox /raw)."""
    import email
    import email.policy
    import email.utils
    msg = email.message_from_bytes(raw_bytes, policy=email.policy.default)
    name, addr = email.utils.parseaddr(str(msg.get("From", "")))
    date = None
    if msg.get("Date"):
        try:
            dt = email.utils.parsedate_to_datetime(str(msg["Date"]))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            date = dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except (TypeError, ValueError):
            pass
    return {"from_name": name or None, "from_addr": addr.lower() or None, "date": date,
            "message_id": str(msg.get("Message-ID", "")).strip().strip("<>") or None,
            "in_reply_to": str(msg.get("In-Reply-To", "")).strip().strip("<>") or None,
            "subject": str(msg.get("Subject", "")).strip() or None}


def lore(a, http, store):
    """public-inbox search (Atom, x=A) on lore.kernel.org; stores each hit's /raw message.
    Sequential, robots.txt honoured (Http.get), honest USER_AGENT, 429/Retry-After via Http.
    An Anubis or other non-200 answer stops the run: it is never solved or worked around."""
    base = f"https://{a.host}/{a.list}/"
    key = f"lore|{a.host}|{a.list}|{a.query}"
    since = a.since or store.cursor(key)
    q = a.query + (f" d:{since[:10]}.." if since else "")
    newest, offset, pages, seen, skipped = since or "", 0, 0, 0, []
    while a.max_items is None or seen < a.max_items:
        url = base + "?" + urllib.parse.urlencode({"q": q, "x": "A", "o": offset})
        status, body, headers = http.get(url, "application/atom+xml")
        ctype = (headers.get("Content-Type") or "").lower()
        if status != 200 or "atom" not in ctype:
            raise RuntimeError(f"HTTP {status} ({ctype or 'no type'}) for {url}; not worked "
                               "around (see docs/COLLECTORS.md)")
        entries = lore_entries(body)
        pages += 1
        if not entries:
            break
        for e in entries:
            if a.max_items is not None and seen >= a.max_items:
                break
            msg_url = e["url"] if e["url"].endswith("/") else e["url"] + "/"
            status, raw, _ = http.get(msg_url + "raw", "text/plain")
            if status != 200:
                raise RuntimeError(f"HTTP {status} for {msg_url}raw; not worked around")
            h = parse_rfc822(raw)
            seen += 1
            if a.from_addr and h["from_addr"] != a.from_addr.lower():
                skipped.append(msg_url)  # search hit whose From is someone else: not stored
                continue
            store.put(upstream_id="email:" + (h["message_id"] or msg_url), canonical_url=msg_url,
                      actor_id="email:" + (h["from_addr"] or "unknown"),
                      kind="mailing_list_message", title=h["subject"], event_at=h["date"],
                      published_at=h["date"], updated_at=e["updated"], rights=LORE_RIGHTS,
                      raw_bytes=raw, raw_ext=".eml",
                      extra={"from_name": h["from_name"], "in_reply_to": h["in_reply_to"],
                             "list": a.list})
            newest = max(newest, e["updated"] or "")
        offset += len(entries)
    if not a.since and newest:
        store.set_cursor(key, newest)
    return {"query": q, "pages": pages, "messages_seen": seen,
            "skipped_other_sender": skipped, "cursor_now": newest}


NNTP_RIGHTS = ("Public mailing-list archive (public-inbox over NNTP); text is each sender's own. "
               "Store references, hashes and short quotes only; quoted ('>') lines are other "
               "people's.")
MSGID_URL = re.compile(r"^https?://(?:lore\.kernel\.org/(?:[^/]+/)?|lkml\.kernel\.org/r/|"
                       r"patch\.msgid\.link/)([^/?#]+)/?(?:raw)?/?$")


def normalize_msgid(value):
    """A Message-ID from '<id>', 'id', or a lore / lkml.kernel.org/r / patch.msgid.link URL."""
    value = value.strip()
    m = MSGID_URL.match(value)
    if m:
        value = urllib.parse.unquote(m.group(1))
    value = value.strip("<>")
    if not value or "@" not in value or any(c in value for c in " \t\r\n<>"):
        raise ValueError(f"not a Message-ID: {value!r}")
    return value


def lore_msgid_url(msgid):
    """Human-readable reference only; lore's robots.txt bars automated HTTP fetches of it."""
    return "https://lore.kernel.org/all/" + urllib.parse.quote(msgid, safe="@+=-._~!$&'()*,;:") + "/"


class NntpClient:
    """Minimal RFC 3977 reader for ARTICLE <message-id> only (nntplib left the stdlib in 3.13).
    No GROUP, LIST, XOVER, XHDR or NEWNEWS: this client cannot enumerate an archive."""

    def __init__(self, reader, writer, label):
        self.reader, self.writer, self.label = reader, writer, label

    @classmethod
    def connect(cls, host, timeout=30):
        import socket
        import ssl
        try:  # NNTPS first; plain NNTP only if the TLS port cannot be reached at all
            raw = socket.create_connection((host, 563), timeout=timeout)
            sock = ssl.create_default_context().wrap_socket(raw, server_hostname=host)
            label = f"nntps://{host}:563"
        except ssl.SSLError:
            raise  # a certificate problem is not a reason to drop to plaintext
        except OSError:
            sock = socket.create_connection((host, 119), timeout=timeout)
            label = f"nntp://{host}:119"
        client = cls(sock.makefile("rb"), sock.makefile("wb"), label)
        client.sock = sock
        code, line = client._status()
        if code not in (200, 201):
            raise RuntimeError(f"{label} greeting: {line}")
        return client

    def _status(self):
        line = self.reader.readline()
        if not line:
            raise RuntimeError(f"{self.label}: connection closed")
        line = line.decode("utf-8", "replace").rstrip("\r\n")
        try:
            return int(line[:3]), line
        except ValueError:
            raise RuntimeError(f"{self.label}: bad status line {line!r}") from None

    def article(self, msgid):
        self.writer.write(f"ARTICLE <{msgid}>\r\n".encode("utf-8"))
        self.writer.flush()
        code, line = self._status()
        if code != 220:
            raise RuntimeError(f"{self.label} ARTICLE <{msgid}>: {line}")
        lines = []
        while True:
            ln = self.reader.readline()
            if not ln:
                raise RuntimeError(f"{self.label}: connection closed inside an article")
            ln = ln.rstrip(b"\r\n")
            if ln == b".":
                break
            lines.append(ln[1:] if ln.startswith(b"..") else ln)  # undo dot-stuffing
        return b"\n".join(lines) + b"\n"

    def close(self):
        try:
            self.writer.write(b"QUIT\r\n")
            self.writer.flush()
            self._status()
        except (OSError, RuntimeError):
            pass
        if getattr(self, "sock", None):
            self.sock.close()


def nntp_message(a, http, store, connect=NntpClient.connect):
    """Fetch individual messages by Message-ID over NNTP (owner decision 2026-11-22: only messages
    an existing record or collected payload already links). Sequential, one connection; any error
    stops the run. --from-addr keeps only those senders; --parents also fetches the one message a
    kept message replies to (In-Reply-To, else the last References id), never further hops."""
    import email
    import email.policy
    keep = {x.lower() for x in (a.from_addr or [])}
    queue = [(normalize_msgid(m), None) for m in a.message_id]
    done, stored, skipped, client = set(), [], [], None
    try:
        while queue:
            msgid, context_for = queue.pop(0)
            if msgid in done:
                continue
            done.add(msgid)
            if http.max_requests is not None and http.used >= http.max_requests:
                raise Budget(f"request budget of {http.max_requests} exhausted")
            if client is None:
                client = connect(a.host)
            http.used += 1
            started = time.monotonic()
            try:
                raw = client.article(msgid)
            except RuntimeError as exc:
                http.log.append({"url": f"{client.label}/<{msgid}>", "error": str(exc)})
                raise
            http.log.append({"url": f"{client.label}/<{msgid}>", "status": 220,
                             "ms": round((time.monotonic() - started) * 1000)})
            h = parse_rfc822(raw)
            if h["message_id"] != msgid:
                raise RuntimeError(f"asked for <{msgid}>, got <{h['message_id']}>")
            if context_for is None and keep and h["from_addr"] not in keep:
                skipped.append({"message_id": msgid, "from": h["from_addr"]})
                continue
            msg = email.message_from_bytes(raw, policy=email.policy.default)
            refs = str(msg.get("References", "")).split()
            refs = [r.strip("<>") for r in refs if r.strip("<>")]
            store.put(upstream_id="email:" + msgid, canonical_url=lore_msgid_url(msgid),
                      actor_id="email:" + (h["from_addr"] or "unknown"),
                      kind="mailing_list_message", title=h["subject"], event_at=h["date"],
                      published_at=h["date"], updated_at=None, rights=NNTP_RIGHTS,
                      raw_bytes=raw, raw_ext=".eml",
                      extra={"from_name": h["from_name"], "in_reply_to": h["in_reply_to"],
                             "references": refs or None, "via": client.label,
                             "newsgroups": str(msg.get("Newsgroups", "")).strip() or None,
                             "context_for": context_for})
            stored.append({"message_id": msgid, "from": h["from_addr"],
                           "context_for": context_for})
            parent = h["in_reply_to"] or (refs[-1] if refs else None)
            if a.parents and context_for is None and parent:
                queue.append((parent, msgid))
    finally:
        if client is not None:
            client.close()
    return {"host": a.host, "stored": stored, "skipped_other_sender": skipped}


X_PRICE_PER_POST_READ = 0.005  # USD, pay-per-use since 2026-02-06 (no free tier; checked 2026-11-22)


def x_posts(a, http, store):
    """A user's own posts via the official X API v2 (GET /2/users/{id}/tweets), newest first,
    continuing from the stored since_id. Every post read is billed to the owner's X developer
    account, so --max-posts is required: that cap protects money, it is not a guess about need.
    The API serves at most the 3,200 most recent posts per user (docs.x.com timelines)."""
    if not http.x_token:
        raise ValueError("X_BEARER_TOKEN is not set (X API pay-per-use bearer token)")
    user, _ = http.json(f"https://api.x.com/2/users/by/username/{urllib.parse.quote(a.username)}")
    if "data" not in user:
        raise RuntimeError(f"X user lookup failed: {user.get('errors')}")
    uid, handle = user["data"]["id"], user["data"]["username"]
    key = f"x-posts|{uid}|{a.exclude or ''}"
    since_id = store.cursor(key)
    params = {"max_results": min(100, a.max_posts),
              "tweet.fields": "created_at,conversation_id,referenced_tweets,lang,note_tweet"}
    if a.exclude:
        params["exclude"] = a.exclude
    if since_id:
        params["since_id"] = since_id
    read, newest, token = 0, since_id, None
    if a.max_posts < 5:
        raise ValueError("--max-posts must be at least 5 (the API's minimum page size)")
    while True:
        remaining = a.max_posts - read
        if remaining < 5:  # a page of 5 would be billed beyond the cap
            break
        params["max_results"] = min(100, remaining)
        if token:
            params["pagination_token"] = token
        data, _ = http.json(f"https://api.x.com/2/users/{uid}/tweets?" +
                            urllib.parse.urlencode(params))
        posts = data.get("data", [])
        for t in posts:
            read += 1
            raw = json.dumps(t, ensure_ascii=False, sort_keys=True).encode("utf-8")
            store.put(upstream_id=f"x:post:{t['id']}",
                      canonical_url=f"https://x.com/{handle}/status/{t['id']}",
                      actor_id=f"x:{handle}:{uid}", kind="x_post", title=None,
                      event_at=t.get("created_at"), published_at=t.get("created_at"),
                      updated_at=t.get("created_at"), rights=X_RIGHTS, raw_bytes=raw,
                      raw_ext=".json",
                      extra={"conversation_id": t.get("conversation_id"),
                             "referenced_tweets": t.get("referenced_tweets")})
            if newest is None or int(t["id"]) > int(newest):
                newest = t["id"]
        token = data.get("meta", {}).get("next_token")
        if not posts or not token:
            break
    if newest:
        store.set_cursor(key, newest)
    return {"user_id": uid, "username": handle, "posts_read": read, "cursor_now": newest,
            "estimated_cost_usd": round(read * X_PRICE_PER_POST_READ, 3)}


X_EMBED_HOST = "cdn.syndication.twimg.com"
X_EMBED_RIGHTS = ("X Terms; text is the account holder's own. Fetched from X's public embed "
                  "endpoint (no login) by owner decision 2026-11-22, although its robots.txt "
                  "disallows crawlers. Store references, hashes and short quotes; raw stays local.")
X_STATUS_RE = re.compile(r"(?:https?://(?:www\.|mobile\.)?(?:x|twitter)\.com/"
                         r"([A-Za-z0-9_]{1,15})/status(?:es)?/)?([0-9]{5,20})")


def x_embed_token(post_id):
    """The token X's own embed widget sends (react-tweet's getToken): base36 of id/1e15*pi,
    with zeros and the point removed."""
    import math
    value = (int(post_id) / 1e15) * math.pi
    whole, frac = int(value), value - int(value)
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    while True:
        out = digits[whole % 36] + out
        whole //= 36
        if not whole:
            break
    for _ in range(12):
        frac *= 36
        out += digits[int(frac)]
        frac -= int(frac)
    return re.sub(r"0+", "", out) or "a"


def x_embed(a, http, store):
    """Single X posts by URL or id, via X's public embed endpoint; no account, no API key.
    Owner decision 2026-11-22: allowed despite the endpoint's robots.txt. Only posts already
    linked from collected sources; there is no timeline or search without an account. Posts whose
    author is not in --handle are listed as skipped, not stored."""
    ids = list(a.post or [])
    if a.posts_from:
        ids += [ln.strip() for ln in Path(a.posts_from).read_text("utf-8").splitlines() if ln.strip()]
    handles = {h.lower().lstrip("@") for h in a.handle}
    stored, skipped, missing, seen = [], [], [], set()
    for ref in ids:
        m = X_STATUS_RE.fullmatch(ref.strip())
        if not m:
            raise ValueError(f"not an X post URL or id: {ref}")
        pid = m.group(2)
        if pid in seen:
            continue
        seen.add(pid)
        url = (f"https://{X_EMBED_HOST}/tweet-result?" +
               urllib.parse.urlencode({"id": pid, "token": x_embed_token(pid)}))
        status, body, _ = http._raw(url)  # owner decision: robots.txt not applied to this host
        if status == 404 or not body.strip() or body.strip() == b"{}":
            missing.append({"id": pid, "status": status})  # deleted, protected or age-gated
            continue
        if status != 200:
            raise RuntimeError(f"HTTP {status} for post {pid}")
        t = json.loads(body)
        if t.get("__typename") == "TweetTombstone" or "user" not in t:
            missing.append({"id": pid, "status": status, "typename": t.get("__typename")})
            continue
        user = t["user"]
        handle, uid = user.get("screen_name", ""), user.get("id_str")
        if handle.lower() not in handles:
            skipped.append({"id": pid, "author": handle})
            continue
        quoted = (t.get("quoted_tweet") or {}).get("id_str")
        parent = t.get("in_reply_to_status_id_str")
        store.put(upstream_id=f"x:post:{pid}", canonical_url=f"https://x.com/{handle}/status/{pid}",
                  actor_id=f"x:{handle}:{uid}", kind="x_post", title=None,
                  event_at=t.get("created_at"), published_at=t.get("created_at"), updated_at=None,
                  rights=X_EMBED_RIGHTS, raw_bytes=json.dumps(t, ensure_ascii=False,
                                                               sort_keys=True).encode("utf-8"),
                  raw_ext=".json", extra={"via": X_EMBED_HOST, "in_reply_to": parent,
                                          "quoted_post": quoted,
                                          "text_may_be_truncated": bool(t.get("note_tweet"))})
        stored.append({"id": pid, "author": handle, "created_at": t.get("created_at")})
    return {"stored": stored, "skipped_other_author": skipped, "unavailable": missing}


# --- Research papers (papers/<paper_id>/sources.json) -------------------------------------------
ARXIV_OAI = "https://oaipmh.arxiv.org/oai"  # official harvesting interface; export.arxiv.org's
# robots.txt disallows all agents (checked 2026-11-22), so it is not used.
ARXIV_ID_RE = re.compile(r"^(?:arXiv:)?(\d{4}\.\d{4,5})(v\d+)?$", re.I)
PAPER_RIGHTS_NOTE = ("Raw text stays local (data/raw); commit envelopes, hashes and short quotes "
                     "only. Licence per paper: ")


def _xml_text(el, path, ns):
    found = el.find(path, ns)
    return " ".join(found.text.split()) if found is not None and found.text else None


def _rfc2822_iso(value):
    import email.utils
    try:
        return email.utils.parsedate_to_datetime(value).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (TypeError, ValueError):
        return None


def arxiv_metadata(xml_bytes):
    """Parse an OAI-PMH arXivRaw record: versions with dates, licence, withdrawal comments."""
    ns = {"o": "http://www.openarchives.org/OAI/2.0/", "r": "http://arxiv.org/OAI/arXivRaw/"}
    root = ET.fromstring(xml_bytes)
    err = root.find("o:error", ns)
    if err is not None:
        raise RuntimeError(f"arXiv OAI error {err.get('code')}: {err.text}")
    raw = root.find(".//r:arXivRaw", ns)
    if raw is None:
        raise RuntimeError("arXiv OAI response has no arXivRaw record")
    versions = [{"version": v.get("version"), "date": _rfc2822_iso(_xml_text(v, "r:date", ns)),
                 "size": _xml_text(v, "r:size", ns)} for v in raw.findall("r:version", ns)]
    comments = _xml_text(raw, "r:comments", ns)
    return {"id": _xml_text(raw, "r:id", ns), "title": _xml_text(raw, "r:title", ns),
            "authors": _xml_text(raw, "r:authors", ns), "versions": versions,
            "license": _xml_text(raw, "r:license", ns), "comments": comments,
            "journal_ref": _xml_text(raw, "r:journal-ref", ns), "doi": _xml_text(raw, "r:doi", ns),
            "categories": _xml_text(raw, "r:categories", ns),
            "abstract": _xml_text(raw, "r:abstract", ns),
            "withdrawn_signal": bool(comments and re.search(r"withdraw", comments, re.I))}


def pdf_to_text(pdf_bytes):
    """pdftotext (poppler) via a temp file; returns UTF-8 text bytes or raises RuntimeError."""
    import shutil
    import tempfile
    exe = shutil.which("pdftotext")
    if not exe:
        raise RuntimeError("pdftotext not found (install poppler-utils)")
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "paper.pdf"
        src.write_bytes(pdf_bytes)
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        out = subprocess.run([exe, "-enc", "UTF-8", str(src), "-"], capture_output=True,
                             timeout=120, creationflags=flags)
        if out.returncode != 0:
            raise RuntimeError("pdftotext failed: " + out.stderr.decode("utf-8", "replace"))
        return out.stdout


def arxiv(a, http, store):
    """Metadata (all versions, licence, withdrawal signal) from arXiv's OAI-PMH service, then the
    text of the requested versions (default: latest) from arxiv.org/html, falling back to the PDF
    converted with pdftotext. robots.txt and its Crawl-delay are honoured."""
    m = ARXIV_ID_RE.match(a.arxiv_id.strip())
    if not m:
        raise ValueError(f"not an arXiv id: {a.arxiv_id}")
    aid = m.group(1)
    url = ARXIV_OAI + "?" + urllib.parse.urlencode({
        "verb": "GetRecord", "identifier": f"oai:arXiv.org:{aid}", "metadataPrefix": "arXivRaw"})
    status, body, _ = http.get(url)
    if status != 200:
        raise RuntimeError(f"HTTP {status} for {url}")
    meta = arxiv_metadata(body)
    versions = meta["versions"]
    rights = PAPER_RIGHTS_NOTE + (meta["license"] or "unknown")
    authors = "paper-authors:" + (meta["authors"] or "unknown")
    # The OAI response carries a responseDate, so hash the parsed record, not the raw bytes.
    meta_bytes = json.dumps(meta, ensure_ascii=False, sort_keys=True).encode("utf-8")
    store.put(upstream_id=f"arxiv:{aid}:meta", canonical_url=f"https://arxiv.org/abs/{aid}",
              actor_id=authors, kind="paper_metadata",
              title=meta["title"], event_at=versions[0]["date"] if versions else None,
              published_at=versions[0]["date"] if versions else None,
              updated_at=versions[-1]["date"] if versions else None, rights=rights,
              raw_bytes=meta_bytes, raw_ext=".json")
    wanted = a.version or ([versions[-1]["version"]] if versions else [])
    if a.all_versions:
        wanted = [v["version"] for v in versions]
    dates = {v["version"]: v["date"] for v in versions}
    texts = []
    for ver in wanted:
        if ver not in dates:
            raise ValueError(f"{aid} has no version {ver} (has {sorted(dates)})")
        canonical = f"https://arxiv.org/abs/{aid}{ver}"
        status, body, _ = http.get(f"https://arxiv.org/html/{aid}{ver}")
        extra = {"arxiv_version": ver}
        if status == 200:
            raw, ext, extra["text_from"] = body, ".html", "arxiv-html"
        elif status == 404:  # no HTML rendering (older papers): PDF, converted locally
            status, pdf, _ = http.get(f"https://arxiv.org/pdf/{aid}{ver}")
            if status != 200:
                raise RuntimeError(f"HTTP {status} for PDF {aid}{ver}")
            raw, ext = pdf_to_text(pdf), ".txt"
            extra.update(text_from="arxiv-pdf+pdftotext", pdf_sha256=sha256(pdf))
        else:
            raise RuntimeError(f"HTTP {status} for HTML {aid}{ver}")
        store.put(upstream_id=f"arxiv:{aid}{ver}:text", canonical_url=canonical,
                  actor_id=authors, kind="paper_text",
                  title=meta["title"], event_at=dates[ver], published_at=dates[ver],
                  updated_at=None, rights=rights, raw_bytes=raw, raw_ext=ext, extra=extra)
        texts.append({"version": ver, "from": extra["text_from"], "bytes": len(raw)})
    return {"arxiv_id": aid, "versions": versions, "license": meta["license"],
            "withdrawn_signal": meta["withdrawn_signal"], "texts": texts}


OPENALEX_STABLE = ("id", "doi", "title", "type", "publication_date", "is_retracted", "language",
                   "primary_location", "locations", "ids", "authorships", "best_oa_location",
                   "referenced_works")


def openalex(a, http, store):
    """One OpenAlex work (by DOI or OpenAlex id): venue, type, retraction flag, locations,
    authorships and references. Volatile counts go in the envelope, not the hashed payload, so a
    citation tick is not a new revision. Single-work lookups cost nothing without a key
    (X-RateLimit-Cost-USD: 0, checked 2026-11-22)."""
    key = a.work.strip()
    if key.lower().startswith("10."):
        key = "doi:" + key
    status, body, _ = http.get("https://api.openalex.org/works/" +
                               urllib.parse.quote(key, safe=":/"))
    if status != 200:
        raise RuntimeError(f"HTTP {status} for OpenAlex work {key}")
    w = json.loads(body)
    stable = {k: w.get(k) for k in OPENALEX_STABLE}
    payload = json.dumps(stable, ensure_ascii=False, sort_keys=True).encode("utf-8")
    venue = ((w.get("primary_location") or {}).get("source") or {}).get("display_name")
    store.put(upstream_id="openalex:" + w["id"].rsplit("/", 1)[-1], canonical_url=w["id"],
              actor_id="openalex", kind="paper_index_record", title=w.get("title"),
              event_at=None, published_at=w.get("publication_date"),
              updated_at=w.get("updated_date"), rights="OpenAlex metadata, CC0",
              raw_bytes=payload, raw_ext=".json",
              extra={"is_retracted": w.get("is_retracted"), "type": w.get("type"),
                     "venue": venue, "cited_by_count_at_collection": w.get("cited_by_count")})
    return {"openalex_id": w["id"], "venue": venue, "type": w.get("type"),
            "is_retracted": w.get("is_retracted"), "cited_by_count": w.get("cited_by_count")}


CROSSREF_STABLE = ("DOI", "type", "title", "author", "container-title", "published",
                   "published-online", "published-print", "update-to", "updated-by", "relation",
                   "license", "URL")


def crossref(a, http, store):
    """One Crossref DOI record: publication type and dates, and correction/retraction notices
    (update-to / updated-by), which is where publishers register errata and retractions."""
    doi = a.doi.strip()
    status, body, _ = http.get("https://api.crossref.org/works/" +
                               urllib.parse.quote(doi, safe="/"))
    if status != 200:
        raise RuntimeError(f"HTTP {status} for Crossref DOI {doi}")
    msg = json.loads(body)["message"]
    stable = {k: msg.get(k) for k in CROSSREF_STABLE}
    updates = (msg.get("updated-by") or []) + (msg.get("update-to") or [])
    parts = ((msg.get("published") or {}).get("date-parts") or [[]])[0]
    payload = json.dumps(stable, ensure_ascii=False, sort_keys=True).encode("utf-8")
    store.put(upstream_id="crossref:" + doi.lower(), canonical_url="https://doi.org/" + doi,
              actor_id="crossref", kind="paper_registry_record",
              title=(msg.get("title") or [None])[0], event_at=None,
              published_at="-".join(f"{p:02d}" for p in parts) or None, updated_at=None,
              rights="Crossref metadata (facts)", raw_bytes=payload, raw_ext=".json",
              extra={"updates": [{"type": u.get("type"), "DOI": u.get("DOI")} for u in updates],
                     "referenced_by_count_at_collection": msg.get("is-referenced-by-count")})
    return {"doi": doi, "type": msg.get("type"), "updates": updates}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = p.add_subparsers(dest="adapter", required=True)
    common = argparse.ArgumentParser(add_help=False)
    who = common.add_mutually_exclusive_group(required=True)
    who.add_argument("--engineer")
    who.add_argument("--paper", help="paper id (papers/<id>/sources.json)")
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
    lo = sub.add_parser("lore", parents=[common],
                        help="public-inbox search (lore.kernel.org); robots.txt honoured")
    lo.add_argument("--query", required=True,
                    help='public-inbox search, e.g. f:torvalds@linux-foundation.org s:"..." d:2024-01-01..')
    lo.add_argument("--list", default="all", help="inbox name (default: all)")
    lo.add_argument("--host", default="lore.kernel.org", help="public-inbox host")
    lo.add_argument("--from-addr", help="store only messages whose From address matches")
    lo.add_argument("--since", help="override cursor (ISO date)")
    nm = sub.add_parser("nntp-message", parents=[common],
                        help="single messages by Message-ID over NNTP (no group scans)")
    nm.add_argument("--message-id", action="append", required=True,
                    help="Message-ID, <id>, or a lore / patch.msgid.link URL; repeatable")
    nm.add_argument("--host", default="nntp.lore.kernel.org", help="NNTP host (563, then 119)")
    nm.add_argument("--from-addr", action="append",
                    help="store only messages from this address (repeatable); others are listed")
    nm.add_argument("--parents", action="store_true",
                    help="also store the one message each kept message replies to (one hop)")
    xp = sub.add_parser("x-posts", parents=[common],
                        help="a user's posts via the paid X API v2; needs X_BEARER_TOKEN")
    xp.add_argument("--username", required=True, help="X handle without @")
    xp.add_argument("--max-posts", type=int, required=True,
                    help=f"required spend cap: each post read costs ${X_PRICE_PER_POST_READ}")
    xp.add_argument("--exclude", choices=("replies", "retweets", "replies,retweets"))
    xe = sub.add_parser("x-embed", parents=[common],
                        help="single X posts by URL/id via X's public embed endpoint; no login")
    xe.add_argument("--post", action="append", help="post URL or id; repeatable")
    xe.add_argument("--posts-from", help="file with one post URL or id per line")
    xe.add_argument("--handle", action="append", required=True,
                    help="the engineer's verified X handle(s); posts by others are skipped")
    ax = sub.add_parser("arxiv", parents=[common], help="arXiv metadata (OAI-PMH) + version text")
    ax.add_argument("--arxiv-id", required=True)
    ax.add_argument("--version", action="append", help="e.g. v2; repeatable (default: latest)")
    ax.add_argument("--all-versions", action="store_true")
    oa = sub.add_parser("openalex", parents=[common], help="one OpenAlex work by DOI or W-id")
    oa.add_argument("--work", required=True)
    cr = sub.add_parser("crossref", parents=[common], help="one Crossref DOI record")
    cr.add_argument("--doi", required=True)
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
        store = (Store(a.engineer, a.source) if a.engineer else
                 Store(a.paper, a.source, subject="papers"))
        token = github_token() if a.adapter.startswith("github") else None
        http = Http(a.max_requests, token,
                    os.environ.get("X_BEARER_TOKEN") if a.adapter == "x-posts" else None)
        fn = {"github-items": github_items, "github-actions": github_actions,
              "github-commits": github_commits, "github-files": github_files,
              "youtube-transcript": youtube_transcript, "lore": lore,
              "nntp-message": nntp_message, "x-posts": x_posts, "x-embed": x_embed,
              "feed": feed, "page": page, "arxiv": arxiv, "openalex": openalex,
              "crossref": crossref}[a.adapter]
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
