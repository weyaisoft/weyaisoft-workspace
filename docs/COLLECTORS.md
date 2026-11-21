# Source collection contracts (research plan; collectors not implemented yet)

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

No collector here is currently operational. Build them incrementally and demonstrate evidence quality on a small corpus before mass collection.
