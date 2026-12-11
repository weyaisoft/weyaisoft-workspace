#!/usr/bin/env python3
"""Bounded source discovery for an engineer, from live data only (GitHub API + the engineer's own
linked site). Adds new leads to engineers/<id>/sources.json as `candidate` and records identity
facts on the GitHub profile entry. It never marks content as evidence and never deletes sources.

python tools/discover.py --engineer simon-willison [--max-requests 12] [--dry-run]
python tools/discover.py --all-unresearched
"""
import argparse
import json
import re
import sys
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collect  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
FEED_RE = re.compile(r'<link[^>]+type="application/(?:rss|atom)\+xml"[^>]*>', re.I)
HREF_RE = re.compile(r'href="([^"]+)"', re.I)


def today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def discover(engineer_id, handle, http):
    found = {"identity": None, "repos": [], "site": None, "feeds": [], "problems": []}
    try:
        user, _ = http.json(f"https://api.github.com/users/{handle}")
    except RuntimeError as exc:
        found["problems"].append(f"GitHub user {handle}: {exc}")
        return found
    found["identity"] = {k: user.get(k) for k in ("login", "id", "name", "company", "blog", "bio",
                                                  "twitter_username", "created_at",
                                                  "public_repos", "followers")}
    repos, url = [], f"https://api.github.com/users/{handle}/repos?per_page=100&sort=pushed"
    while url:  # every page: no cap on how many repos an engineer owns
        page, headers = http.json(url)
        repos += page
        m = re.search(r'<([^>]+)>;\s*rel="next"', headers.get("Link", "") or "")
        url = m.group(1) if m else None
    # Forks are excluded because a fork is not the engineer's own work (attribution rule in
    # AGENTS.md); archived repos are kept and marked, since they hold past decisions.
    own = sorted([r for r in repos if not r.get("fork")],
                 key=lambda r: r.get("pushed_at") or "", reverse=True)
    found["repos"] = [{"full_name": r["full_name"], "url": r["html_url"],
                       "stars": r.get("stargazers_count"), "pushed_at": r.get("pushed_at"),
                       "archived": r.get("archived"), "description": r.get("description") or ""}
                      for r in own]
    blog = (user.get("blog") or "").strip()
    if blog:
        if not blog.startswith("http"):
            blog = "https://" + blog
        found["site"] = blog
        try:
            status, body, _ = http.get(blog)
            if status == 200:
                html = body.decode("utf-8", "replace")
                for tag in FEED_RE.findall(html):
                    m = HREF_RE.search(tag)
                    if m:
                        found["feeds"].append(urllib.parse.urljoin(blog, m.group(1)))
            else:
                found["problems"].append(f"site {blog}: HTTP {status}")
        except PermissionError as exc:
            found["problems"].append(str(exc))
        except Exception as exc:  # network errors are findings, not crashes
            found["problems"].append(f"site {blog}: {type(exc).__name__}: {exc}")
    return found


def merge(engineer_id, found, dry_run=False):
    path = ROOT / "engineers" / engineer_id / "sources.json"
    manifest = json.loads(path.read_text("utf-8"))
    sources = manifest["sources"]
    have = {s["url"].rstrip("/").lower() for s in sources}
    n = len(sources)
    added = []

    def add(title, url, kind, collector, note):
        nonlocal n
        if url.rstrip("/").lower() in have:
            return
        n += 1
        sid = f"{engineer_id}-source-{n:02d}"
        while any(s["id"] == sid for s in sources):
            n += 1
            sid = f"{engineer_id}-source-{n:02d}"
        sources.append({"id": sid, "title": title, "url": url, "kind": kind,
                        "proposed_collector": collector, "status": "candidate",
                        "verified_at": None, "rights_reviewed_at": None,
                        "notes": f"Discovered {today()} by tools/discover.py: {note}"})
        have.add(url.rstrip("/").lower())
        added.append(sid)

    ident = found.get("identity")
    if ident:
        gh = next((s for s in sources if s["kind"] == "github_profile"
                   and "gist." not in s["url"]), None)
        if gh:
            gh["identity_check"] = {**ident, "checked_at": today()}
    for r in found["repos"]:
        add(r["full_name"], r["url"], "github_repository", "github",
            f"own non-fork repo{' (archived)' if r['archived'] else ''}, {r['stars']} stars, "
            f"pushed {(r['pushed_at'] or '')[:10]}; {r['description']}")
    if found.get("site"):
        add("Personal site (from GitHub profile)", found["site"], "writing", "feed_or_crawl",
            "linked from the GitHub profile blog field (first-party link)")
    for f in found["feeds"]:
        add("Site feed", f, "writing", "feed", "advertised by the site's own <link rel=alternate>")
    if not dry_run:
        path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", "utf-8")
    return added


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--engineer")
    g.add_argument("--all-unresearched", action="store_true")
    p.add_argument("--max-requests", type=int, default=None,
                   help="optional per-engineer request budget; default: none")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args()
    index = json.loads((ROOT / "engineers" / "index.json").read_text("utf-8"))["engineers"]
    targets = [e for e in index if (e["id"] == a.engineer if a.engineer
                                    else e.get("stage") in ("seeded_unresearched", "sources_discovered"))]
    if not targets:
        print(json.dumps({"ok": False, "error": "no matching engineer"}))
        return 1
    token = collect.github_token()
    out = []
    for e in targets:
        http = collect.Http(a.max_requests, token)
        try:
            found = discover(e["id"], e["github_handle"], http)
        except collect.Budget as exc:
            found = {"identity": None, "repos": [], "site": None, "feeds": [],
                     "problems": [str(exc)]}
        added = merge(e["id"], found, a.dry_run)
        ident = found.get("identity") or {}
        out.append({"engineer_id": e["id"], "roster_name": e["name"],
                    "github_name": ident.get("name"), "blog": ident.get("blog"),
                    "x_handle": ident.get("twitter_username"), "company": ident.get("company"),
                    "active_repos": [r["full_name"] for r in found["repos"]],
                    "feeds": found["feeds"], "sources_added": added,
                    "problems": found["problems"], "requests": http.used})
    print(json.dumps({"ok": True, "data": out, "meta": {"dry_run": a.dry_run}}, indent=2,
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
