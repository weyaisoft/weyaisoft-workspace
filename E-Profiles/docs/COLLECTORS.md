# Source collection contracts

> Status 2026-11-21: an experimental bounded collector exists (`tools/collect.py`: `github-items`, `github-actions`, `github-commits`, `github-files`,
`youtube-transcript`, `feed`, `page`, `lore`, `nntp-message`, `x-posts`, `x-embed`). It is run by hand or by an agent, not on a schedule. See `research/EXPERIMENTS.md` E1 and the retrievability table below.

All adapters should emit a common envelope:
`{source_id, upstream_id, canonical_url, actor_id, event_at, published_at, collected_at, revision, content_hash, rights, payload_pointer, collection_status}`.

- **GitHub**: git history by clone/fetch; REST/GraphQL for PRs, reviews, inline comments, issues, discussions, commits, releases, linked RFCs. Paginate; retain immutable commit SHAs, line anchors and upstream IDs. Attribute individual actions. Handle API quotas.
- **Blogs/websites**: RSS/Atom, sitemap, structured metadata, stable links; fetch under robots/terms policy, detect updates, preserve revision/hash.
- **YouTube**: API for channel and video metadata. Obtain transcripts only via lawful, actually available transcript sources or permissioned transcription. Official captions.download is restricted to users who may edit videos; do not assume unrestricted access.
- **Podcasts**: RSS, episode metadata, published transcripts; transcription only where licensed/authorised; separate speakers.
- **X/social**: the paid official API (`x-posts`) for timelines; single linked posts without login through X's public embed endpoint (`x-embed`, owner decision 2026-11-22). Keep permalinks and thread relation, capture edits/deletions where allowed.
- **Bluesky**: public AT Protocol endpoints for posts, threads, identifiers, edits; respect provider limits/terms.
- **Reddit/Hacker News**: permitted APIs with provenance, author, reply thread and timestamp. Honour access rules and deletion.
- **Conferences**: event programme, speaker pages, slides, recording and transcript availability; verify speaker identity.

Source manifest entry status lifecycle: `candidate -> verified -> collecting -> active` (or `blocked`, `unavailable`, `retired`). Those states describe source accessibility, not truth of claims.

Required operational behavior: incremental cursors, retry and backoff, deduplication, change detection, rate budgets, licence metadata, error reports, source-to-extraction trace, and reviewable updates. Keep raw large media and cloned Git object databases **outside** this repository; store only safe references, derived structured facts and small fair-use quotations.

Build incrementally and demonstrate evidence quality on a small corpus before mass collection.

## Retrievability (checked 2026-11-21 for Theo and Poteto)

| Source | Retrievable? | How / why not |
|---|---|---|
| GitHub PRs, issues, comments, reviews | Yes | REST + search with token; 5000 req/h, search 30/min, 1000 results per query |
| Personal sites (t3.gg, no.lol) | Yes | no.lol has RSS; t3.gg has no feed or sitemap, so pages are fetched one at a time from the blog index |
| Speaker Deck | Metadata yes | robots.txt allows profile pages; slides are images/PDF, no talk transcript |
| YouTube | Yes (owner decision 2026-11-21) | `youtube-transcript` adapter: public captions via the open-source youtube-transcript-api; only videos from a verified channel id; raw text stays in gitignored `data/raw` |
| Twitch | Not collected (owner decision: YouTube only for video) | Helix needs app credentials; VODs expire; no transcripts |
| X | With the owner's paid key | `x-posts` adapter (official API v2). No free tier since 2026-02-06; $0.005 per post read; needs `X_BEARER_TOKEN` (see below) |
| Bluesky | Yes | Public AppView API, no auth; Theo's handle is domain-verified, Poteto's is not linked from a verified source |

## Mailing lists: `lore` adapter (public-inbox)

`python tools/collect.py lore --engineer E --source S --query 'f:addr s:"subject" d:2024-01-01..'
[--list all] [--host lore.kernel.org] [--from-addr addr] [--since DATE]`

- Reads public-inbox Atom search pages (`/<list>/?q=...&x=A&o=<offset>`), paging by offset until
  an empty page, then fetches each hit's `/<msgid>/raw` and stores it as a `.eml` payload.
  Requests are sequential through `Http` (honest `USER_AGENT`, robots.txt, request budget,
  429/5xx with Retry-After).
- Envelope: `upstream_id` `email:<Message-ID>`, `actor_id` `email:<From address>`,
  `event_at`/`published_at` from the Date header (UTC), `in_reply_to`, `from_name`, `list`.
  `--from-addr` stores only messages whose From matches (other senders are listed, not stored).
  The cursor is per (host, list, query) and adds `d:<date>..` on the next run; dedup and
  revisions come from `Store`.
- Any non-200 or non-Atom answer (403, an Anubis proof-of-work page) stops the run. The adapter
  never sends a browser User-Agent or solves challenges.
- `research/extract/build_records.py` reads `.eml` payloads as the text/plain body minus quoted
  (`>`) lines, so a verbatim quote can only match the sender's own unquoted words.

**lore.kernel.org, checked 2026-11-22:** the honest UA gets HTTP 200 for Atom search, but
`https://lore.kernel.org/robots.txt` ends with `User-agent: *` / `Disallow: /`, so the adapter
refuses every lore HTTP route (search, `/raw`, `t.mbox.gz`, `new.atom`). Nothing is collected
from lore over HTTP. Decision 2026-11-22 (owner delegated): NNTP (`nntp.lore.kernel.org`), an
access route kernel.org documents, may fetch individual messages by Message-ID when an existing
record already links them (e.g. `Link:` trailers in collected commits). Group scans over NNTP
would be crawling and are not used. The adapter works for public-inbox hosts
whose robots.txt allows it.

### `nntp-message` adapter (single messages by Message-ID)

`python tools/collect.py nntp-message --engineer E --source S --message-id ID [--message-id ID ...]
[--host nntp.lore.kernel.org] [--from-addr addr ...] [--parents]`

- `--message-id` takes `id`, `<id>` or a `https://lore.kernel.org/<list>/<id>/`,
  `https://lkml.kernel.org/r/<id>` or `https://patch.msgid.link/<id>` link (percent-decoded).
  Only use IDs that an existing record or collected payload already links (e.g. `Link:` trailers).
- One sequential connection: NNTPS (563) first, plain NNTP (119) only if 563 cannot be reached
  (a TLS certificate failure stops the run). The only command sent is `ARTICLE <message-id>`;
  the client has no GROUP, LIST, XOVER/XHDR or NEWNEWS, so it cannot enumerate an archive.
  Python 3.13 removed `nntplib`; the client is a small socket/ssl reader in `collect.py`.
- Any non-220 answer, a closed connection or a returned Message-ID that differs from the one
  asked for stops the run. `--max-requests` counts ARTICLE commands.
- `--from-addr` (repeatable) stores only messages from those senders; others are fetched for the
  check and listed in `skipped_other_sender`, not stored. `--parents` also stores the one message
  each kept message replies to (`In-Reply-To`, else the last `References` id) as context
  (`context_for` in the envelope); it never follows further hops.
- Envelope: `upstream_id` `email:<Message-ID>`, `actor_id` `email:<From address>`, dates from the
  Date header (UTC), `canonical_url` `https://lore.kernel.org/all/<msgid>/` as the human-readable
  reference (never fetched), plus `via`, `in_reply_to`, `references`, `newsgroups`. The payload is
  the article as `.eml`, so `build_records.py` drops quoted (`>`) lines as for `lore`.
- First run 2026-11-22 (linus-torvalds-source-15): 23 Message-IDs from `Link:` trailers of the
  collected Linus Torvalds commits, `--from-addr torvalds@linux-foundation.org --parents`;
  24 ARTICLE commands, no errors, 1 message of his plus its parent stored.

## X: `x-posts` adapter (official API v2, paid)

`X_BEARER_TOKEN=... python tools/collect.py x-posts --engineer E --source S --username HANDLE
--max-posts N [--exclude replies|retweets|replies,retweets]`

- Pricing checked 2026-11-22 (third-party summaries of docs.x.com): pay-per-use since
  2026-02-06, no free tier, $0.005 per post read, $0.010 per user lookup; new accounts get a
  one-time $20 credit for saving a payment card. The API serves at most the 3,200 most recent
  posts per user (800 with `exclude=replies`).
- `--max-posts` is required and is a hard ceiling on posts billed (the API's minimum page size
  is 5, so the adapter stops rather than request a page that would exceed it). Each run reports
  `estimated_cost_usd`. This is the one collector with a mandatory cap: it protects the owner's
  money.
- Envelope: `upstream_id` `x:post:<id>`, `actor_id` `x:<handle>:<user id>`, canonical
  `https://x.com/<handle>/status/<id>`; cursor = newest post id (`since_id`) per user.
- Only the account holder's own posts are collected; replies quote or address other people, so
  extraction must attribute only the account holder's words.

## Attribution warning: agent-written text

Many 2026 PR bodies are drafted by coding agents under the engineer's account (E1: 38% of sampled Theo t3code PRs carry a Claude Code marker; 52% of Poteto's cursor/plugins PRs carry a Cursor agent marker). Treat such text as the account's published, accountable statement, not as proof of personal wording. `research/extract/build_records.py` records this as a limitation automatically.

### `x-embed` adapter (single X posts, no login)

`python tools/collect.py x-embed --engineer E --source S --handle H [--handle H2] (--post URL_OR_ID ... | --posts-from FILE)`

- Fetches `https://cdn.syndication.twimg.com/tweet-result?id=ID&token=T`, the endpoint X's own
  embed widget uses; `T` is computed as the widget does. No account, cookies or API key.
- Owner decision 2026-11-22: the owner has no X account and approved this route although the
  endpoint's robots.txt (`Disallow: /`) and `publish.x.com/robots.txt` (`Disallow: /oembed`) bar
  crawlers. Robots.txt is not applied to this one host; everything else in `Http` is unchanged.
- Only posts already linked from collected, verified sources. There is no timeline, search or
  reply listing without an account, so coverage is limited to linked posts.
- Posts by anyone other than `--handle` are listed as `skipped_other_author`, not stored.
  Deleted, protected or age-gated posts are listed as `unavailable`.
- Long posts (`note_tweet`) may be truncated in this payload; the envelope flags
  `text_may_be_truncated`.
- First run 2026-11-22: 78 posts stored (steipete 60, dhh 6, theo 3, poteto 3, antfu7 3,
  badlogicgames 2, simonw 1), 0 unavailable, 0 misattributed; ~0.3 s per post.
