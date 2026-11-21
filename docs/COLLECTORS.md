# Source collection contracts

> Status 2026-11-21: an experimental bounded collector exists (`tools/collect.py`: `github-items`, `github-actions`, `feed`, `page`). It is run by hand or by an agent, not on a schedule. See `research/EXPERIMENTS.md` E1 and the retrievability table below.

All adapters should emit a common envelope:
`{source_id, upstream_id, canonical_url, actor_id, event_at, published_at, collected_at, revision, content_hash, rights, payload_pointer, collection_status}`.

- **GitHub**: git history by clone/fetch; REST/GraphQL for PRs, reviews, inline comments, issues, discussions, commits, releases, linked RFCs. Paginate; retain immutable commit SHAs, line anchors and upstream IDs. Attribute individual actions. Handle API quotas.
- **Blogs/websites**: RSS/Atom, sitemap, structured metadata, stable links; fetch under robots/terms policy, detect updates, preserve revision/hash.
- **YouTube**: API for channel and video metadata. Obtain transcripts only via lawful, actually available transcript sources or permissioned transcription. Official captions.download is restricted to users who may edit videos; do not assume unrestricted access.
- **Podcasts**: RSS, episode metadata, published transcripts; transcription only where licensed/authorised; separate speakers.
- **X/social**: official platform APIs subject to entitlement, rate and terms; keep permalinks and thread relation, capture edits/deletions where allowed.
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
| YouTube | Metadata only | Public RSS (latest 15) or Data API key. Transcripts: `captions.download` needs channel-owner OAuth; scraping timedtext breaks ToS |
| Twitch | No | Helix needs app credentials; VODs expire; no transcripts |
| X | No | Unauthenticated clients get a JS shell; API read access is a paid tier |
| Bluesky | Yes | Public AppView API, no auth; Theo's handle is domain-verified, Poteto's is not linked from a verified source |

## Attribution warning: agent-written text

Many 2026 PR bodies are drafted by coding agents under the engineer's account (E1: 38% of sampled Theo t3code PRs carry a Claude Code marker; 52% of Poteto's cursor/plugins PRs carry a Cursor agent marker). Treat such text as the account's published, accountable statement, not as proof of personal wording. `research/extract/build_records.py` records this as a limitation automatically.
