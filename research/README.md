# Research workspace

Experimental collection, extraction and evaluation work. Nothing here is a settled architecture.

| Path | What it is | Committed? |
|---|---|---|
| `collection/<engineer>/<source_id>.jsonl` | Append-only envelopes from `tools/collect.py` (URL, upstream id, actor, dates, revision, sha256, rights, payload pointer, short title) | yes |
| `collection/<engineer>/cursors.json` | Incremental cursors, one per distinct query | yes |
| `../data/raw/<source_id>/` | Raw payloads (PR bodies, comments, pages, feed items) | **no** (gitignored) |
| `extract/<engineer>.spec.json` | Hand-made extraction: evidence picks, quotes, decisions, methods, evolution | yes |
| `extract/build_records.py` | Turns a spec into `engineers/<id>/*.jsonl`; refuses quotes not found verbatim in the collected payload; flags agent-written PR text | yes |
| `EXPERIMENTS.md` | Experiment log with measurements and verdicts | yes |

## Reproduce

```sh
# collect (bounded; needs GITHUB_TOKEN or a logged-in gh CLI for GitHub adapters)
python tools/collect.py github-items --engineer poteto --source poteto-source-07 --repo cursor/plugins --author poteto --max-items 300 --max-requests 5
python tools/collect.py github-actions --engineer theo --source theo-source-03 --repo t3-oss/create-t3-app --number 25 --type issue --actor t3dotgg
python tools/collect.py feed --engineer poteto --source poteto-source-02 --url https://www.no.lol/rss.xml --actor "person:lauren-tan" --rights "..."
python tools/collect.py page --engineer theo --source theo-source-06 --url https://t3.gg/blog/post/what-is-a-harness --actor "..." --rights "..."
# extract (needs the raw payloads from the collect step on this machine)
python research/extract/build_records.py theo
python tools/eprofiles.py validate
```

Raw payloads are not in Git, so a fresh clone can query and validate records but cannot re-run `build_records.py` until it re-collects; content hashes show whether the upstream text changed since extraction.
