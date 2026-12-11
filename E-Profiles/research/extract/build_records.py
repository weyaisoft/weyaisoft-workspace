#!/usr/bin/env python3
"""Build evidence records from a hand-written extraction spec plus collected envelopes.

The spec (research/extract/<engineer>.spec.json) holds what a researcher decided: the URL, basis,
attribution, summary, limitations and a short quote. This script fills provenance from the
collector's envelope (content_hash, published/collected dates, upstream id) and REFUSES to write a
record whose quote is not literally present in the collected payload. It also flags agent-authored
PR text so attribution limits are recorded rather than forgotten.

Usage: python research/extract/build_records.py <engineer>   (needs data/raw from a collector run)
       python research/extract/build_records.py --paper <paper_id>   (paper evidence + claims)
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AGENT_MARKERS = [
    (re.compile(r"CURSOR_AGENT_PR_BODY"), "PR body carries a Cursor agent marker: the text was "
     "likely drafted by an agent under the account holder's direction. Treat wording as the "
     "account's published statement, not proof of personal authorship of each sentence."),
    (re.compile(r"Generated with \[Claude Code\]|claude\.com/claude-code"), "PR body carries a "
     "Claude Code 'Generated with' marker: text likely agent-drafted under the account holder's "
     "direction; the account holder opened and is accountable for it."),
]


def norm(text):
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


QUOTED = re.compile(r"^\s*(>|&gt;)")


def email_author_text(raw_bytes):
    """Text/plain body of one RFC822 message minus quoted ('>') lines, which are other people's
    words; a quote spanning a quoted block therefore cannot match. Headers are excluded."""
    import email
    import email.policy
    msg = email.message_from_bytes(raw_bytes, policy=email.policy.default)
    parts = [p for p in msg.walk() if p.get_content_type() == "text/plain"
             and p.get_content_disposition() != "attachment"] or [msg]
    lines = []
    for part in parts:
        try:
            body = part.get_content()
        except (LookupError, KeyError, ValueError):
            body = part.get_payload(decode=True) or b""
        if isinstance(body, bytes):
            body = body.decode("utf-8", errors="replace")
        lines += [ln for ln in str(body).splitlines() if not QUOTED.match(ln)]
    return "\n".join(lines)


def payload_text(env):
    if env["payload_pointer"].endswith(".eml"):  # mailing-list message (lore adapter)
        return email_author_text((ROOT / env["payload_pointer"]).read_bytes())
    raw = (ROOT / env["payload_pointer"]).read_text("utf-8", errors="replace")
    if env["payload_pointer"].endswith(".json"):
        obj = json.loads(raw)
        if "versions" in obj and "abstract" in obj:  # arXiv metadata (papers): title + abstract
            return (obj.get("title") or "") + "\n" + (obj.get("abstract") or "")
        if "snippets" in obj:  # YouTube transcript
            return " ".join(s["text"] for s in obj["snippets"])
        if obj.get("__typename") == "Tweet":  # X post (x-embed adapter): author's text only
            note = (obj.get("note_tweet") or {}).get("text") or ""
            return (obj.get("text") or "") + ("\n" + note if note else "")
        if "message" in obj and "files" in obj:  # commit: message plus patches
            return obj["message"] + "\n" + "\n".join(f.get("patch") or "" for f in obj["files"])
        return obj.get("body") or ""
    if env["payload_pointer"].endswith(".html"):
        raw = re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S)
        return re.sub(r"<[^>]+>", " ", raw)
    return raw


def main(engineer, subject="engineers"):
    """subject "papers": spec research/extract/papers/<id>.spec.json, envelopes from
    research/collection/papers/<id>, output papers/<id>/evidence.jsonl and claims.jsonl."""
    papers = subject == "papers"
    spec_dir = ROOT / "research" / "extract" / ("papers" if papers else "")
    spec = json.loads((spec_dir / f"{engineer}.spec.json").read_text("utf-8"))
    coll = ROOT / "research" / "collection" / (f"papers/{engineer}" if papers else engineer)
    envelopes = {}
    for path in coll.glob("*.jsonl"):
        for line in path.read_text("utf-8").splitlines():
            if line.strip():
                env = json.loads(line)
                # Several envelopes can share a URL (a feed item and the page it links to,
                # or revisions); keep all, newest first.
                envelopes.setdefault(env["canonical_url"], []).insert(0, env)
    out, problems = [], []
    for item in spec["evidence"]:
        candidates = envelopes.get(item["url"], [])
        if not candidates:
            problems.append(f"{item['id']}: no collected envelope for {item['url']}")
            continue
        quote = item.get("quote")
        env = text = None
        for cand in candidates:
            cand_text = payload_text(cand)
            if not quote or norm(quote) in norm(cand_text):
                env, text = cand, cand_text
                break
        if env is None:
            problems.append(f"{item['id']}: quote not found verbatim in any collected payload "
                            f"for {item['url']}")
            continue
        limitations = list(item.get("limitations", []))
        for pattern, note in AGENT_MARKERS:
            if pattern.search(text):
                limitations.append(note)
        rec = {
            "id": item["id"], ("paper_id" if papers else "engineer_id"): engineer,
            "source_id": env["source_id"],
            "url": item["url"], "upstream_id": env["upstream_id"], "basis": item["basis"],
            "attribution": item["attribution"], "locator": item.get("locator"),
            "event_at": item.get("event_at", env.get("merged_at") or env.get("published_at")),
            "published_at": env.get("published_at") or item.get("published_at"),
            "collected_at": env["collected_at"], "content_hash": env["content_hash"],
            "summary": item["summary"], "quote": quote, "limitations": limitations,
        }
        out.append(rec)
    if problems:
        print(json.dumps({"ok": False, "problems": problems}, indent=2))
        return 1
    target = ROOT / subject / engineer / "evidence.jsonl"
    target.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in out), "utf-8")
    kinds = ("claims",) if papers else ("decisions", "methods", "evolution")
    owner = "paper_id" if papers else "engineer_id"
    for kind in kinds:
        rows = spec.get(kind, [])
        path = ROOT / subject / engineer / f"{kind}.jsonl"
        path.write_text("".join(json.dumps({owner: engineer, **r}, ensure_ascii=False)
                                + "\n" for r in rows), "utf-8")
    print(json.dumps({"ok": True, "evidence": len(out),
                      **{k: len(spec.get(k, [])) for k in kinds}}))
    return 0


if __name__ == "__main__":
    if sys.argv[1] == "--paper":
        sys.exit(main(sys.argv[2], subject="papers"))
    sys.exit(main(sys.argv[1]))
