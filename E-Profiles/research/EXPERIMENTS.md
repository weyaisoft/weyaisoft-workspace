# Experiment log

Small, reversible experiments. Each entry: question, setup, measurement, verdict, next step.

## E1 — Bounded GitHub/feed/page collector (2026-11-21)

**Question.** Can a stdlib-only collector pull attributable items incrementally, idempotently and cheaply enough to scale later?

**Setup.** `tools/collect.py` with four adapters (`github-items`, `github-actions`, `feed`, `page`), request budget, retry/backoff, robots.txt checks for web hosts, per-query cursors, dedup by `(upstream_id, sha256)`, revision numbering, raw payloads outside Git.

**Measured.**

| Run | Items | Requests | Wall time |
|---|---|---|---|
| poteto PRs in cursor/plugins | 186 | 2 | 3.4 s |
| poteto PRs in react/react | 567 | 6 | 11.7 s |
| theo PRs in pingdotgg/t3code (first 300 of 1446) | 300 | 3 | 4.3 s |
| immediate re-run (cursor/plugins) | 0 new, 1 unchanged | 1 | 0.6 s |
| no.lol RSS | 33 | 2 (incl. robots.txt) | 0.7 s |

Committed envelope log: 1,236 envelopes = 1.1 MB. Raw payloads: 8.8 MB (not committed).

**Found and fixed.** Cursors were keyed per source, so a narrow ad-hoc query moved the main incremental cursor forward and would have skipped items. Now keyed per distinct query; `--since` overrides never write a cursor. Windows console encoding crashed on non-ASCII output; stdout is now UTF-8.

**Found, not fixed.**
- **Agent-written PR text.** 113 of 300 (38%) sampled t3code PR bodies by t3dotgg carry a Claude Code "Generated with" marker; 96 of 186 (52%) of poteto's cursor/plugins bodies carry a Cursor agent marker. Account authorship ≠ personal wording. `build_records.py` now adds a limitation to any evidence whose payload has a marker. Unmarked bodies may also be agent-written.
- Search API caps a query at 1,000 results; the ascending `updated` cursor handles it across runs but one run cannot exceed it.
- Envelope log growth: about 0.9 KB per item. At full roster scale (tens of thousands of items) it should move out of Git or be compacted. Decide when it passes about 20 MB.

**Discovery miss (found by the owner, 2026-11-21).** `t3dotgg/tstack` (Theo's personal agent skills, 2026-10-24, about 4.3k stars) was not in the seed catalogue. My first pass only expanded catalogue repos for Theo. I listed Poteto's own non-fork repos but did not do the same for Theo. Fix: discovery for every engineer must list the account's own non-fork repos sorted by push date and add any active ones as sources. `github-commits` and `github-files` adapters were added to collect it (6 commits, 15 files at a pinned SHA, 21 requests).

**Verdict.** Works at this scale. Not yet scheduled or autonomous. Next: a `plan` file per engineer listing the queries to refresh, plus a scheduler (cron/CI) once extraction quality justifies more volume.

## E2 — Agent access: budgeted context, trace, MCP adapter (2026-11-21)

**Question.** Can agents get a small, citable pack quickly, and does an MCP surface add value over the CLI?

**Setup.** `context` now returns compact records with evidence URLs under a character budget, with `--as-of` (only records whose evidence was published by that date). Added `trace` (record → evidence → collection envelopes and revisions → related records) and `timeline`. `tools/eprofiles_mcp.py` is a stdio MCP server, about 170 lines, that calls the same functions. `.mcp.json` registers it for Claude Code in this repo.

**Measured** (5 tasks, Theo + Poteto, Windows, Python 3.14):

| | Value |
|---|---|
| MCP initialize + tools/list | 36 ms; tool schemas 2,630 chars |
| MCP `eprofiles_context` median | 5.4 ms |
| CLI `context` median (new process each call) | 58 ms |
| Pack size, default budget 6,000 chars | ~1,400 tokens |
| Top-1 hit relevant (4 in-domain tasks) | 4/4 by inspection |
| Off-domain task ("Kubernetes operator in Go") | 0 matches (correct) |
| `trace` of one decision | 11 KB |

**Verdict.** Latency is not a deciding factor (both well under 100 ms). MCP's value is reaching agents without shell or repo access. Its cost is 2.6 KB of tool schemas in each session. Lexical retrieval worked here because the corpus is tiny and the queries share words with the records. It already misses obvious synonyms ("defaults" vs "default"), and Q6 of E3 got an irrelevant pack. Do not choose embeddings or a graph until E3 has a valid design to measure them with.

## E17 — First-use agent trial; fixes; default size limits removed (2026-11-22)

**Setup.** A fresh Opus 5.5 agent that had not built E-Profiles used only AGENTS.md, the skills
and the CLI on three tasks: a vector index for an agent memory service (paper + engineer
evidence), an LLM-judge step for agent-written PRs, and multi-region Postgres failover (out of
scope). It reported every friction point. Calls took 0.25-0.81 s.

**Found and fixed.**

| Finding | Cause | Fix |
|---|---|---|
| `context` for the vector-index task returned 0 matches | two unrelated comparisons (2.2 KB, 1.8 KB) filled the 6,000-char default budget; antirez-dec-0009 was found but omitted | comparisons only through records at or above the E15 cut-off; no default budget |
| `decide` matched unrelated questions (q-hardware-target, q-capability-distribution) | questions reached through records just above the retrieval threshold (0.528) | each question has `match_strength` strong/weak (E15 cut-off); strong first |
| `cmp-0001` has a recorded test but `decide`/`wwtd` hid it | status `open` is correct (E10 saturated), but the result was not shown | `recorded_result` in the suggestion and wwtd plans |
| `meta.retrieval` said `lexical_bootstrap` / `not queried yet` on papers, match, decide | the CLI held two copies of the module | `eprofiles` aliased when run as a script; meta from the response's own retrieval |
| paper claim ids logged as `unknown_influences` | only engineer records counted | papers, claims, paper evidence, links and code artifacts count |
| antirez-dec-0009 and antirez-meth-0005 unverified | added for the paper pilot without a check | verified by separate agents (2 minor, fixed, re-checked: both supported) |
| `--help` covered 8 of 22 commands | | every command has help |
| paper pack `score` unexplained; omitted claims invisible | | `score_note`, `omitted_ids` |

**Not changed.** `match --role "measure and control LLM judge bias"` misses poteto-meth-0003
(dense similarity 0.451, below the calibrated retrieval threshold 0.5276 that rejects off-domain
queries); `search "HNSW"` returns nothing (0.485). Single acronyms and some phrasings sit below
the threshold; lowering it was not measured. The `next` hint on empty results says to describe
the problem in words.

**Size limits.** The trial called large outputs (`buckets` 181 KB, `decide` up to 71 KB)
friction. A 12,000-character default for `decide`/`wwtd`, a 40% comparison cap and compact
`buckets` were added, then removed: there was no evidence they are needed (owner rule: no limits
without evidence), and the one measured effect of a default budget was harmful (the 6,000-char
`context` default dropped the relevant record above). Since this entry no tool has a default
size limit; `context`, `papers`, `decide` and `wwtd` take an optional `max_chars`, `buckets` an
optional `compact`. Whether budgets help agents is untested.

## E16 — Paper-claim search: lexical vs dense vs hybrid (2026-11-22)

**Question.** `eprofiles_papers` ranked claims lexically only. Does dense retrieval improve which
claims an agent sees, and can it tell when the collected papers do not cover a question?

**Setup.** A separate agent wrote 40 queries from the 8 paper titles only (30 in-scope, 5
near-scope, 5 off-scope; `research/eval/paper-queries-v1.json`). `research/eval/build_claim_pool.py`
pooled every lexical hit plus the dense (bge-m3) top 8 per query: 765 query-claim pairs, labelled
blind by three separate Opus 5.5 agents (`research/eval/CLAIM-LABEL-BRIEF.md`); 24 pairs went to all
three (22/24 exact agreement, 24/24 on relevant vs not). 31 queries have at least one
relevant claim (30 in-scope, 1 near-scope); 9 have none. Odd queries choose, even queries report
(`research/eval/analyse_claims_v1.py`).

**Result.** nDCG@3 on answerable queries (relevant=2, partial=1):

| Ranker | dev | held-out |
|---|---|---|
| lexical (before) | 0.677 | 0.688 |
| dense alone | 0.648 | 0.706 |
| hybrid: reciprocal-rank fusion of lexical hits and dense hits ≥ 0.50 (chosen) | 0.754 | 0.749 |

Coverage: lexical answered 5 of the 9 unanswerable queries with claims. A single utility
that rewarded returning nothing for them chose a hard dense gate, but that gate returned nothing
for 3 answerable in-scope queries (q11, q14, q24): a false "no research exists". Adopted instead:
claims are still returned, and the result is `low-coverage` when the best dense similarity is below
0.53 (chosen on dev by flag rate difference). Flagged: dev unanswerable 4/4, answerable
2/16; held-out unanswerable 4/5, answerable 1/15. Off-scope questions with no lexical hit and no claim
above the dense floor still return `insufficient-evidence`.

Latency (40 queries, warm service): hybrid median 114 ms (p90 124), lexical 3 ms; packs stayed
within the 6k-character budget then in force (median 5.6k; no default budget since E17). `match` with one role: 125 ms median.

**Change.** `research_papers.ranked_claims` / `search`: hybrid when the embedding service answers
and `calibration.json` `paper_claims` matches its model; lexical otherwise (`retrieval` and
`retrieval_reason` say which). Each claim carries `dense_similarity` and `lexical_score`; the pack
carries `best_dense_similarity`; `result` is `matches`, `low-coverage` or `insufficient-evidence`.
`tools/eprofiles.py` `dense_search` serves any corpus (records, claims).

**Threats.** 40 queries, 61 claims, one model family for writer and labellers (separate agents).
The pool holds only claims some system retrieved; a relevant claim neither found is invisible to
recall. The coverage gate rests on 9 unanswerable queries.

## E15 — Tightening match's `adjacent` tier with blind relevance labels (2026-11-22)

**Question.** E12 found `adjacent` too broad (8-12 of 15 engineers per agent-workflow role). Can a
cut-off separate relevant from unrelated candidates, measured rather than guessed?

**Setup.** A separate agent wrote 48 roles from 24 tasks (36 in-domain, 6 near-domain, 6
off-domain) without reading any records (`research/eval/match-roles-v1.json`).
`research/eval/build_match_pool.py` ran match's retrieval for every role and kept every engineer the
old `adjacent` tier would list, with the 3 records it cites: 155 pairs with dense bge-m3 retrieval,
426 with the lexical fallback. Six separate Opus 5.5 agents (3 per backend) labelled each pair
blind (no scores or ranks) as relevant / partial / not-relevant from the cited records
(`research/eval/MATCH-LABEL-BRIEF.md`); 24 pairs per backend went to all three labellers.
Agreement on those: dense 18/24 exact, 22/24 on relevant vs not; lexical 23/24 exact, 23/24 on relevant vs not. Rules (absolute best-score cut, gap or ratio
to the role's top score, hit count, combinations) were ranked by precision-weighted F0.5 on 12 dev
tasks (both roles of a task on the same side; lexical grid values from dev scores only) and
reported on the other 12 (`research/eval/analyse_match_v1.py`). A first split by alternate roles
put sister roles of one task on both sides; an independent reviewer flagged it and the split was
redone by task (same dense cut; the lexical rule changed from a single cut to the one below).

**Result (dense).** Chosen: `best >= 0.6`.

| Rule | kept | precision (relevant) | precision (relevant+partial) | recall (relevant) | not-relevant kept |
|---|---|---|---|---|---|
| old adjacent, all tasks | 155/155 | 0.348 | 0.568 | 1.0 | 67 |
| chosen, dev tasks | 20/78 | 0.95 | 1.0 | 0.731 | 0 |
| chosen, held-out tasks | 19/77 | 0.947 | 1.0 | 0.643 | 0 |

**Result (lexical fallback).** Chosen: `best >= 15.22 and >= 0.8 x role top` (the role's top score over all engineers).

| Rule | kept | precision (relevant) | precision (relevant+partial) | recall (relevant) | not-relevant kept |
|---|---|---|---|---|---|
| old adjacent, all tasks | 426/426 | 0.134 | 0.246 | 1.0 | 321 |
| chosen, dev tasks | 19/223 | 0.895 | 1.0 | 0.567 | 0 |
| chosen, held-out tasks | 22/203 | 0.818 | 0.955 | 0.667 | 1 |
| best >= 15.22 alone, held-out tasks | 29/203 | 0.759 | 0.966 | 0.815 | 1 |

Below the cut, 17 of 116 dense pairs and
22 of 385 lexical pairs were relevant, so they are not discarded: `match` returns them per
role as `weak_matches` (engineer, best record id, similarity) and states the measured share.
Near- and off-domain roles produced 2 dense and 43 lexical pairs, all
not-relevant; none clears either cut.

**Change.** `research_papers.match`: `adjacent` needs the best retrieved record at or above the
rule in `calibration.json` `match_adjacent.<backend>` (dense only for the calibrated model); each
role carries `retrieval`, `adjacent_cutoff` and `adjacent_min_similarity`, because the backend can
change mid-call. `per_role` now limits shown candidates and lists the rest in
`candidates_not_shown` (before, they fell into `no_evidence`). `direct` keeps the retrieval
threshold: the paper link is independent evidence, and the cut would have dropped antirez for
"implement an HNSW index" (his record scores 0.574). Re-run of match-v0: negative controls
excluded 13/13 (was 12/13), no unexpected direct 6/6, off-domain empty 1/1;
expected adjacent present 1/2 (was 2/2): for "choose reviewer and judge models" the expected
Poteto, Theo and Steinberger (0.569-0.577) are now the top three `weak_matches`, not candidates.

**Threats.** Labellers are the same model as the role writer (separate agents, the owner's rule).
Labels judge the 3 cited records (up to 900 characters each; `match` shows 240-character
summaries), not the whole profile. 12 held-out tasks over one corpus of 15 engineers. The lexical
cut is an IDF sum tied to the current corpus; re-measure after large collection changes.

## E14 — pap-0002: research the model lacks (2026 paper) on this repo's own decision (2026-11-22)

**Setup.** `research/experiments/pap-0002/` (pre-registered). Revised hypothesis after E13: paper
intelligence helps when the model lacks the information. Case: this repo's decision whether to
verify Opus-extracted records with same-family (Anthropic) verifiers while the other vendor is out
of quota. New evidence collected through the pipeline: arXiv 2609.17857 "Who Judges Matters"
(v1 2026-09-15, after the model's training data: same-family judge lift 3.4-8.4 pp in four
open-weight families, pairwise, closed models and verifiable tasks untested) and 2502.01534
"Preference Leakage" (ICLR 2026; v1->v3 reversed its student-size finding). 17 claims + 9 links
extracted, verified (16 supported, 9 minor, 1 overstated) and fixed before the arms ran.

**Result.** A0 none 7/8; A1 engineers 8/8; A2 papers 8/8; A3 both 8/8. All four made the same
decision (verify now with two non-extractor Anthropic models, label provisional/same-family,
cross-vendor re-check later, planted errors). A2/A3 cited the 2026 paper correctly with its limits
but also repeated a pipeline error: our status said `preprint` for the ICLR 2026 paper (status
came only from Crossref; fixed to use OpenAlex venue type). Tokens: 53.8k / 65.6k / 57.7k / 66.4k.

**Verdict.** Stop rule met (needed +2 points and no new errors; got +1 with errors). Two outcome
tests, no measurable decision benefit. Recommendation recorded in the pilot doc: keep the slice,
do not scale collection, discovery or matching without a case where a decision turns on a
research result. Side benefit: the 2026 paper is directly relevant to this repo's own
verification policy (all arms converged on the same protocol, which E-Profiles can adopt).

## E13 — pap-0001: do paper claims or engineer evidence improve a real decision? (2026-11-22)

**Setup.** `research/experiments/pap-0001/` (pre-registered before any arm ran). Task: decide
whether and when E-Profiles' exact bge-m3 search (1024-d) needs an approximate index as the corpus
grows to 1M, and write a benchmark. Four arms, Opus 5.5 high, one run each, isolated folders, no
web or repo access: A0 nothing, A1 engineer evidence (`context` + `match` output), A2 paper claims
(`papers` output), A3 both. Ground truth measured first on the Linux benchmark host: exact top-10 at 1M =
128.7 ms single query, 3.9 GB; query embedding 0.5-1.1 s; corpus embedding ~0.47 s/doc.

**Result.** A0 8/8, A1 8/8, A2 8/8, A3 7/8 (blind Opus grader; benchmarks run by me on the
server, all four within 1% of the measured 1M latency). Every arm kept exact search and named
corpus embedding (~132 h at 1M) as the bottleneck; every arm underestimated 1M latency from local
extrapolation, and no context fixed that. Paper claims were taken up (data-dependence caveats
appear only in A2/A3); engineer evidence added nothing an unaided arm lacked. Cost: A0 71.5k
tokens / 183 s; A1 81.1k / 233 s; A2 75.4k / 183 s; A3 87.2k / 244 s.

**Verdict.** No measurable benefit on a decision in a domain the model already knows. Per the
stop rule: no scale-up of paper collection or matching on this basis. Revised hypothesis: research
intelligence pays only where it carries information the agent lacks or holds wrongly (post-training
papers, retractions, failed replications, project-specific measurements). Next test must use such
a case. Threats: one run per arm; the grader and arms are the same model; the task author knew the
ground truth.

## E12 — Research papers as first-class evidence: collection, claims, links, matching (2026-11-22)

**Question.** Can the existing evidence engine take research papers (claims, versions,
challenges) and connect them to engineer records cheaply and honestly, and does capability
matching give usable answers? Pilot stages P1-P4 of `research/PAPER-IMPLEMENTATION-PILOT.md`.

**Design choices (challenging the PR #2 briefs).**
- No second system: papers reuse the collector envelope, `Store`, the quote-checked
  `build_records.py` (now `--paper`), `validate`, retrieval and the MCP server. Five proposed
  object types became three files: `papers/<id>/paper.json` (derived from envelopes only),
  `claims.jsonl` + `evidence.jsonl` (quote-checked), and one `links/links.jsonl` whose typed
  relations cover implementations (`implements` + pinned `artifact`), evaluations
  (`evaluates`/`replicates`/`challenges`) and evolution (`refines`/`supersedes`).
- Seven proposed paper tools and five matching tools became two MCP tools (`eprofiles_papers`,
  `eprofiles_match`) and three CLI commands; each MCP tool costs schema context in every session.
- The four axes of the brief are kept separate per claim: `source_status` (paper.json),
  `basis`, `effectiveness` (EVIDENCE.md vocabulary), `replication`. `validate` rejects
  `validated` without `independently-replicated`.

**Sources checked live (2026-11-22).** arXiv: `export.arxiv.org` robots.txt disallows all
agents, so metadata comes from the OAI-PMH service (`oaipmh.arxiv.org`, arXivRaw: every version
with date, licence, comments); arxiv.org allows /abs, /html, /pdf with Crawl-delay 15 (now
honoured by `Http.get`, including across papers). OpenAlex: single-work lookups cost $0 without a
key (`X-RateLimit-Cost-USD: 0`); searches cost $0.001 from a shared $0.10/day per-IP budget; a free
key needs the owner's email (not requested). Crossref: no key; `update-to`/`updated-by` carry
corrections and retractions. Semantic Scholar: HTTP 429 without a key; not used.

**P1 collection.** 6 papers in two domains (ANN search: HNSW 1603.09320, "Down with the
Hierarchy" 2412.01940, ANN worst case 2310.19126; LLM judges: MT-Bench 2306.05685,
self-recognition 2404.13076, self-preference 2410.21819). 15 versions; 5 papers have arXiv HTML,
HNSW needed PDF + pdftotext. Statuses from Crossref/OpenAlex: 5 peer-reviewed, 1 preprint. All 6
with all versions: 28 requests, 106 s (crawl delay dominates). Rerun: no new envelopes except one
expected metadata revision (abstracts added), i.e. idempotent.

**P2 claims.** Two Opus 5.5 (high) extractors, one per domain (wall time and tokens not captured by the delegate tool): 44 claims, 141
evidence items, all quotes verbatim (builder-enforced), 19 cross-paper links (9 challenges, 6
refines, 3 extends, 1 replicates...). Version tracking found real changes: HNSW v1 claimed simple
deletion with N-independent cost, removed by v4; the hubs paper softened "confirms" to "suggests"
and grew from 1 to 3 memory datasets; MT-Bench added the self-enhancement bias to the abstract in
v2. One claim is `validated` (HNSW hierarchy speedup at d=4/8, reproduced by the hubs paper).
Brief ambiguity caught by `validate`: extractors put open questions in `questions` (bucket ids);
moved to `open_questions`, brief fixed.

**P2 verification** (Opus 5.5 with an adversarial brief; separate agents from the extractors; the
same model is fine per the owner's rule). LLM-judge papers: 14 supported, 5 minor, 1 overstated (a claim listed two
judges the paper excludes). ANN papers + engineer links: 13 supported, 16 minor, 3 overstated,
1 unsupported. Patterns: version histories checked only first vs latest (HNSW v2 already had what
was attributed to v1 only); links aimed at the wrong claim or marked explicit when the paper never
discusses the target; dropped qualifiers ("at least for relatively low dimensional"). The pilot's
only `validated` claim was wrong: the cited replication tested a different comparison; now
`observed`, so no claim is validated. My own links: Poteto's cross-family verifier had been
removed (#1249) and the antirez recall tool measures Redis's modified HNSW, not the paper's; one
link had no supporting evidence and was removed. 33 records fixed; re-check results are in
`research/verify/paper-rounds.json`.

**Closing rounds (2026-11-22).** The 13 links between two papers that had never been checked on their
own, plus 6 fixed records, went to a separate Opus 5.5 verifier: 12 supported, 7 minor (relation
labels stronger than the source, e.g. `extends`/`refines` where the papers measure different
quantities; dropped hedges such as "preliminary"; k-NN mislabelled per version; E-Profiles'
comparisons worded as the paper's). Fixed, then re-checked by fresh agents until clean
(7 → 4 → 1 → 1 record). Four links changed relation or source, so they have new ids; the old
ids show as `replaced` (`verification()` in `tools/eprofiles.py` now records that). Final: all 97 paper
claims and links supported, none unverified or awaiting re-check.

**Engineer links.** antirez's Redis vector-sets `hnsw.c` cites the paper ("Based on the paper by
Yu. A. Malkov, D. A. Yashunin") and lists deviations; all 21 commits to it in the subtree history
are his (GitHub API). Added antirez-dec-0009 (own HNSW with reciprocal links, int8, true deletion,
graph serialisation) and antirez-meth-0005 (recall test against exact scan, PR #14408), a
`research-implementation` bucket, and 9 links (1 implements with pinned artifact, 1 extends,
1 evaluates, 6 `informs`, which are E-Profiles readings with no claim of influence).
Error caught before commit: I first wrote a BSD licence into the envelope's rights field without
checking; LICENSE at that commit says "Copyright Redis Ltd. All Rights Reserved". Corrected.

**Automatic engineer-to-paper discovery.** The collected corpus (about 29 MB of raw sources,
15 engineers) contains zero arXiv/DOI links. GitHub code search for `arxiv.org/abs`,
`doi.org/10.` and "based on the paper" in repos owned by each engineer (45 requests, 311 s):
46 hits for 7 engineers, about half (23) in code the engineer did not write (Linux files by
other authors, a vendored llama.cpp copy, Apple SDK headers, third-party notices). It missed
the one real implementation link (antirez's HNSW lives in the `redis` org and cites the paper
by name, not URL). Verdict: code search yields candidates that need commit-authorship checks;
org repos and name citations need a different query.

**P3 matching** (`research/eval/match-v0.json`, expectations written before the run by me, the
link author, so not independent; dense retrieval):

| Check | Result |
|---|---|
| expected `direct` found | 2/3 (missed: antirez for "persisting a graph index"; his record is below the retrieval threshold for that wording, shown as `paper_linked_without_role_evidence`) |
| no unexpected `direct` | 6/6 |
| negative controls excluded | 12/13 (antirez appears `adjacent` for "choose judge models") |
| off-domain task returns nobody | 1/1 |
| latency | 134-446 ms per task (3 roles) |

`adjacent` is too broad on agent-workflow roles: 8 and 12 of 15 engineers clear the dense
threshold, which was calibrated to reject off-domain queries, not to separate capability. The
order carries signal (top 3 for the reviewer-model role are the expected Poteto, Theo,
Steinberger), but scores of relevant and unrelated engineers overlap (dhh 0.550 above Sumner
0.539), so no cutoff was invented; candidates now carry `rank`. (Superseded by E15: a cut-off
measured with blind labels.) Two bugs fixed: a paper link made
an engineer `direct` for unrelated roles, and links counted when no paper was in scope.

**P4 access.** MCP schema +1,843 chars (8,489 → 10,332). Claim packs first held one claim per 6k
chars (full view ~3.5k); a compact pack form now fits 3 claims with challenges inline (~1.4k
tokens). Off-domain query returns `insufficient-evidence`. Lexical ranking over claims (no dense
threshold exists for claims yet). Embedding service: per-document cache added after measuring
that any record edit re-embedded everything (390 s for 823 docs).

**Not yet shown.** Whether any of this improves an engineering outcome: pap-0001 (P5).

## E11 — X posts without an account; same-family verification (2026-11-22)

**Collection.** The owner has no X account, so timelines (official API or cookie scrapers) are out.
`tools/collect.py x-embed` fetches single posts from X's public embed endpoint (owner decision,
despite its robots.txt; docs/COLLECTORS.md). Input: the 135 X post links found in already-collected
sources; 78 were by researched engineers (steipete 60, dhh 6, theo 3, poteto 3, antfu7 3,
badlogicgames 2, simonw 1). 78/78 fetched in ~25 s, 0 unavailable, 0 misattributed. 10 long posts
are cut at ~280 characters in this payload and are flagged. Theo's handle was wrong in the seeds
(`t3dotgg`; his GitHub profile gives `theo`).

**Extraction.** About a third of the posts carried an engineering choice; the rest were jokes,
links or chit-chat. 25 new records (Steinberger 16, dhh 3, Anthony Fu 3, Theo 1, Poteto 1,
Willison 1); 3 new questions merged into the taxonomy (taxonomy-merge-2026-11-22.json).

**Verification.** Codex could not be used: both Codex accounts behind the local proxy were in
quota cooldown (~62-65 h left at 08:06), and the Codex client hangs on the proxy's 429 instead of
failing. That hang is also why the cmp-0001 Codex graders (E10) produced nothing in 5.5 h.
Claude Sonnet 5.5 verified instead: same family as the extractor, a weaker check (E8: Sonnet and
Codex agreed on 44/45 material errors but kappa ~0.17 on minor ones). Round 1: 14 supported,
10 minor, 1 overstated. Fixes, then recheck: 4 supported, 4 minor, 1 overstated, 2 misattributed
(dhh records that filed a 37signals product announcement as his decision). Those 2 were removed;
the rest fixed; final check 5/5 supported. Result: 23 records, all supported or minor.
Pattern: replied-to posts and company "we" leak into records; separate posts get merged into one
method.
Second check (owner: use Claude models instead of waiting for Codex): Claude Fable 5.2, a different
Claude model from the Opus extractor and the Sonnet verifier, re-checked all 23 blind to the
earlier results: 18 supported, 5 minor (all Peter: small additions to cut-off posts, an unstated
preference marked explicit, a reason applied to the wrong move, an event date). After fixes and
three small re-checks (5, then 2, then 1 record): all 23 supported. Still same family; a
cross-family check is not needed (owner rule 2026-11-22: only self-review is excluded).

## E10 — Reviewer setups on planted defects, testing cmp-0001 (2026-11-22)

**Design.** `research/experiments/cmp-0001/`: 10 synthetic PRs, 20 planted defects (set A written by
Claude, set B by OpenAI), four setups modelled on recorded engineer practice, 3 replicates, paired
runs, findings anonymised and shuffled before blind grading against the truth files.

**Result.** All four setups reached planted recall 1.0 in all 3 replicates (20/20, both author
sets, every class). The benchmark is saturated, so it cannot confirm or reject the hypothesis that
three-provider diversity adds recall. What did differ:

| Setup | Mean findings | Mean FP | FP share | Mean extra real issues |
|---|---|---|---|---|
| a. council (Opus + Sol + Abliteration) | 93 | 16.3 | 18% | 10.0 |
| b. mixed panel (Fable + Opus + Sol) | 105 | 21.0 | 20% | 10.7 |
| c. adversarial same-vendor pair (diff only) | 65 | 11.7 | 18% | 8.7 |
| d. single cross-vendor (Sol) | 43 | 12.7 | 30% | 10.0 |

A single Sol reviewer matched the three-reviewer panels on planted defects and on distinct extra
real issues while producing less than half the findings to read; panels mostly add duplicates.
Its false-positive share is higher (30% vs 18-20%), but its absolute false positives are lower
than either three-seat panel. The diff-only adversarial pair found slightly fewer extra issues
(8.7). Set B was a ceiling: every planted defect was found by 16-18 of 18 reviewer runs, and no real
unplanted issues were graded there.

**Second grader.** Claude Opus 5.5 graded all 569 findings blind (owner: Claude models instead of
waiting for Codex). The two graders gave the same label and defect for 534 (93.8%). Counting only
findings both agree on, recall stays 1.0 for every setup and seat recall is unchanged
(Abliteration 0.917); means per replicate: findings 93 / 105 / 65 / 43, agreed FP 15.0 / 18.7 /
9.7 / 12.3, agreed extra real issues 7.3 / 8.0 / 7.3 / 6.3, disputed 6.7 / 8.3 / 3.3 / 4.0
(setups a / b / c / d). The single-reviewer conclusion holds. Opus also counted one real unplanted
issue in set B (PR 07 `visit_count` counts ticket rows) that Sonnet called false positive.

**Limitations.** Both graders are Claude models, and Opus is also a reviewer seat (grading was
blind to reviewer identity). The OpenAI-family graders stalled for ~5.5 h with no output (Codex
quota cooldown) and were cancelled. Three of the six seats and both graders are Claude models. Abliteration's model family is
unknown. Synthetic defects planted by models are easier than real ones. No wall time or tokens were
recorded. No human reference (owner decision).

**Next.** A harder benchmark is needed before this says anything about diversity: real historical
bugs (reverted or fixed-later commits) or subtler planted defects calibrated so a single reviewer
finds ~50-70%, plus wall time per run. A non-Claude grader is not required (owner rule 2026-11-22).

## E9 — Dense vs lexical retrieval; dense backend shipped (2026-11-22)

**Setup.** `research/eval/run_semantic.py` on the Linux benchmark host (16 CPU cores; the RX 9070 XT was not
used). Same corpus text as lexical (record JSON + question wording, 731 records then). Models
checked current on Hugging Face: Qwen3-Embedding-0.6B (Apache-2.0), microsoft/harrier-oss-v1-0.6b,
BAAI/bge-m3 (MIT; revision 5617a9f6), google/embeddinggemma-2 (failed to load: missing image
dependencies). Off-domain thresholds chosen on the v0 sets only, applied unchanged to blind v1.
Results: `research/eval/semantic-results-v1.json` (produced by the first version of the script;
the committed script also has hybrid sensitivity rows that were not run).

| Arm (blind v1) | hit@3 | recall@8 | off-domain rejected (thresholded) | in-domain wrongly rejected | query ms (CPU) |
|---|---|---|---|---|---|
| lexical (IDF) | 26/30 | 0.589 | 3/10 | 0/30 | 60 |
| Qwen3-Embedding-0.6B | 26/30 | 0.666 | 10/10 | 0/30 | 279 |
| harrier-oss-v1-0.6b | 26/30 | 0.604 | 10/10 | 0/30 | 277 |
| **bge-m3** | **29/30** | **0.674** | **10/10** | **0/30** | 1093 (p95 2566) |
| hybrid RRF + dense gate | 27/30 | 0.674 | 10/10 | 0/30 | - |

bge-m3 threshold: 0.5276 = midpoint between the highest v0 off-domain top-1 (0.485) and the lowest
v0 in-domain top-1 (0.570). The margin is narrow; more off-domain queries may break it.

**Shipped.** `tools/embed_server.py` runs bge-m3 (pinned revision) as a user systemd service on the
Linux benchmark host, bound to its Tailscale address with a bearer token; it caches document embeddings per
corpus hash (first build 12.6 min on CPU, then ~0.5 s per query from Windows). `tools/eprofiles.py`
`ranked()` uses it when reachable and the revision matches the calibration, drops hits below the
threshold, and otherwise falls back to lexical, reporting the backend in `meta.retrieval` /
`pack.retrieval`. `EPROFILES_RETRIEVAL=lexical` forces lexical (unit tests do).

**Integrated check (through `context`, as agents call it):** retrieval-v1 29/30 hit@3, recall@8
0.67; retrieval-v0 10/10, 0.78; off-domain 0/18 queries return records (lexical: 11/18).

**Threats.** 30 blind in-domain and 18 off-domain queries; one corpus. Any record edit changes the
corpus hash, so the first query after an edit re-embeds everything (minutes); incremental
embedding would fix that if it becomes a problem. The client depends on the configured remote embedding host for
the better path; the fallback keeps it working, with the measured lexical quality.

**Verdict.** Keep dense (bge-m3) as the default with lexical fallback.

## E8 — Cross-family verification of extracted records (2026-11-21)

**Setup.** No human review (owner decision). A verifier from a different model family (Codex
gpt-6.2-sol, high effort) checked a seeded stratified sample (`research/verify/build_sample.py
--seed 7`: 2 decisions + 1 method per engineer, 14 engineers, 42 records) against the raw
collected source text: attribution, fidelity, basis, effectiveness, dates. Brief:
`research/verify/VERIFY-BRIEF.md`; result: `research/verify/results-7.json`.

**Result.** 8 supported, 20 minor-issue, 8 overstated, 2 misattributed, 4 insufficient-excerpt,
0 unsupported. Material errors (overstated + misattributed): 10/42 (24%); any issue: 34/42.
No record was invented; the failures are fidelity, not fabrication. Patterns: claims extend past
the quoted passage (alternatives, numbers, later outcomes); tentative proposals recorded as
decisions; team or agent-credited work recorded as the engineer's own; cross-case syntheses marked
`explicit`; retrospective dates used as event dates. All 4 insufficient-excerpt verdicts came from
the 1500-character window, so packages now carry the full source text.

**Decision.** The sample rate is too high to trust unverified records, so every decision, method
and evolution record is verified (271 more, 3 batches by engineer), fixed by a Claude fixer under
`research/verify/FIX-BRIEF.md`, then the fixed records are re-verified by the cross-family
verifier. The extraction brief gained "Fidelity rules" so new engineers start cleaner.

**Full pass (all 313 decision, method and evolution records; sample + `results-all-{1,2,3}.json`).**

| Package | Records | Supported | Minor | Overstated | Misattributed | Insufficient | Unsupported |
|---|---|---|---|---|---|---|---|
| sample-7 | 42 | 8 | 20 | 8 | 2 | 4 | 0 |
| all-1 | 87 | 28 | 42 | 13 | 3 | 1 | 0 |
| all-2 | 87 | 29 | 44 | 8 | 6 | 0 | 0 |
| all-3 | 97 | 46 | 38 | 12 | 1 | 0 | 0 |
| **Total** | **313** | **111 (35%)** | **144 (46%)** | **41 (13%)** | **12 (4%)** | **5** | **0** |

Material errors across the corpus: 53/313 (17%), lower than the sample's 24%. By record type:
methods 19/68 (28%, mostly cross-case syntheses marked explicit), decisions 24/160 (15%),
evolution 10/85 (12%). Full source text removed most insufficient-excerpt verdicts (4/42 with a
1500-character window vs 1/271 with the full text).
Zero unsupported records across 313: the verbatim-quote check in `build_records.py` prevents
fabrication; it cannot prevent over-reading.

**Fix and re-verify.** Three Claude fixers handled 202 flagged records (`fixes-all-{1,2,3}.json`):
200 fixed, 1 removed (a co-maintainer's commit recorded as Zechner's evolution), 1 kept against
the verifier (its excerpt was cut off; the full post supports the record); within fixed records,
several claims were kept by citing passages the verifier had not seen; 2 records were split out
of records that mixed two decisions. Evidence grew from 357 to 418 records, all quotes verbatim
in already-collected payloads; no new sources were collected. The same
cross-family verifier then judged every fixed record fresh:

| Round | Records | Supported | Minor | Material (overstated/misattributed/unsupported) |
|---|---|---|---|---|
| recheck-1 | 70 | 35 | 32 | 3 |
| recheck-2 | 67 | 30 | 30 | 7 |
| recheck-3 | 73 | 44 | 25 | 4 |
| recheck-4 (fixes of the above) | 6 | 1 | 3 | 1 (+1 insufficient) |

Material errors fell from 53/313 (17%) to 14/210 re-checked after one fix round (7%), then to 1 of
6 after the next. The last 3 fixed records are marked `fixed-awaiting-recheck`; one more round was
not run because each round now changes a handful of records and the status is visible to agents.
Final state (731 records validated; 313 decision/method/evolution): 221 supported, 89 minor-issue
(the issue text travels with the record in `context` and `trace`), 3 fixed-awaiting-recheck, 0
known material errors. 25 comparisons citing corrected records were rewritten by a curator; no
relation changed (overlaps narrowed), 2 swapped or added a record.

**Threats.** One verifier model family: its own blind spots are untested (a second-family
verifier on a sample would measure verifier agreement). Minor issues are mostly date and scope
precision; they are disclosed, not fixed. The verifier sometimes consulted linked primary sources
beyond the collected payloads (recheck-3), which is stricter than the collection, not looser.

**Second-verifier agreement (2026-11-22).** Claude Sonnet 5.5 verified, blind, a seeded sample of
45 records (3 per engineer) that Codex had passed (`agreement-sample-11.json`,
`results-agree-11-sonnet.json`):

| Codex \ Sonnet | supported | minor-issue | overstated |
|---|---|---|---|
| supported (37) | 20 | 17 | 0 |
| minor-issue (8) | 2 | 5 | 1 |

Identical verdicts 25/45; supported-vs-any-issue kappa ≈ 0.17. Both verifiers find no material
error in 44/45 records; Sonnet found one (simon-willison-dec-0009: tool output framed as his
labelling decision; fixed). So the post-fix material error rate is about 2% on this sample, while
"minor issue" depends heavily on the verifier: treat it as a caveat, not a defect count. One
Sonnet pattern was an artifact of the package format: it flagged `superseded` records as lacking a
later source, but every superseded record links its successor (checked by script); packages show
one record at a time. Caveat: Sonnet is the extractor's family; Gemini and Grok were disabled in
the orchestrator, so no third family was available.

**Verdict.** Keep cross-family verification as a required step after extraction: it found real
over-reading in 17% of records that the verbatim-quote check cannot catch, and two fix rounds
removed nearly all of it without human review.

## E7 — IDF + stemming, calibrated thresholds, blind evaluation (2026-11-21)

**Why.** With 15 engineers, raw word overlap matched off-domain queries on single generic words
("plan", "write").

**Change.** IDF-weighted scoring with light suffix stemming. Thresholds come from data
(`research/eval/calibrate.py` → `calibration.json`), not guesses: `min_terms` = the fewest distinct
query words any labelled relevant record matched (2); a score threshold only if off-domain and
in-domain scores separate.

**Blind labels.** Another agent wrote 30 in-domain queries with relevance labels
(`retrieval-v1.json`) and 10 off-domain queries (`offdomain-v1.json`) without seeing the taxonomy.

| Set | hit@3 | mean recall@8 |
|---|---|---|
| Own labels v0 (10) | 9/10 | 0.97 |
| Blind labels v1 (30) | 26/30 | 0.58 |

Off-domain: 11/18 queries still return records (e.g. "fix the rate on my mortgage", "write a cover
letter"). Scores do not separate (off-domain ceiling 9.43 > in-domain floor 4.09), so no score
threshold is applied.

**Bug found by the blind set.** The first blind run scored 0/30: once the research-gap cap was
removed (E6), the context header listed every gap and filled the whole budget. The header now
carries `research_gap_count`; the gaps stay available via `profile`.

**Verdict.** Keep IDF + calibration. The gap between own and blind labels (0.97 vs 0.58 recall)
confirms E4's threat: own labels overstated quality. Lexical retrieval cannot reject off-domain
queries or find paraphrases. Next: a semantic retrieval experiment (embeddings vs lexical on the
blind set, off-domain rejection rate as a second metric), run on the Linux benchmark host.

## E6 — Removing unevidenced limits; /wwtd; roster discovery (2026-11-21)

**Owner rule:** no caps or limits without evidence that they are needed.

**Removed:** item and request defaults in the collector and discovery (now optional flags; the server's own rate-limit headers govern), the 120 s ceiling on rate-limit waits (we now wait for GitHub's reset time), title, error and HTML truncation, the cap of 6 repos per engineer and the 365-day activity window (all own non-fork repos, archived ones marked, with full pagination), the result limits in the CLI and MCP (records, search, context, `max_questions`), the 2-comparison / 40% sub-budget in context packs, top-3 records and top-4 evidence per option, the length caps on logged decisions, and summary truncation. In the advisor, the invented numeric score weights, the 60-day volatility window with its "≥2 changes" warning, and the 1.0 "clear choice" margin are replaced by the `docs/EVIDENCE.md` tiers and factual change dates.

**Kept, with evidence:**
- GitHub search 10-page loop: page 11 returns HTTP 422 "Only the first 1000 search results are available" (checked live 2026-11-21).
- Question relevance filter (0.5 × best): E4 measured unrelated comparisons being attached without it.
- Context `max_chars` budget (default 6000, `0` = none): `docs/AGENT-INTERFACE.md` requires strict context budgets. The default matches the E2 measurement (packs of about 1.4k tokens).
- Excluding forks from discovery: attribution rule (a fork is not the engineer's own work).
- Bounded retries on 5xx and network errors (4 attempts with backoff): unbounded retries against a server that is down would hang the run. Rate-limit responses now wait for the server's reset instead.

**Effect on /wwtd:** with tiers instead of invented weights, every current fork is `no-clear-choice`. All options are explicit statements and none has tested effectiveness. The earlier "clear choice" on model pinning came from the weights, not the evidence.

**Discovery for the 13 unresearched engineers** (`tools/discover.py --all-unresearched`, live GitHub API and first-party sites): 1,835 candidate sources were added using about 75 requests in total. All 13 GitHub accounts resolve to the roster names. Four sites advertise feeds (antfu.me, simonwillison.net, steipete.me, mitchellh.com). The GitHub profiles carry an `identity_check` block. Nothing is marked as evidence. Thin own-repo footprints: Anders Hejlsberg (4 repos; work lives in org repos), DHH (8; work in rails/basecamp orgs), Linus Torvalds (9; the GitHub repo is a mirror and discussion happens on mailing lists). These need org-repo and mailing-list adapters.

## E5 — Decision tools for agents (2026-11-21)

**Question.** Can an agent get from 'I face decision X under constraints Y' to a grounded, testable decision through the engine, and report back?

**Built.** `tools/advisor.py` with `decide`, `record_decision` (decision, then outcome by `decision_id`) and `request_gap`, exposed in the CLI and as MCP tools with read-only/local-write annotations. Suggestions are rule-based (see `docs/AGENT-INTERFACE.md`).

**Measured.**
- `decide` output for a two-question decision: about 13 KB (~3.3k tokens). Off-domain decisions return `unmatched` with no suggestion.
- A word-overlap constraint matcher produced noise ("only", "models", "prs") on the first realistic decision. **Removed.** Fit to constraints is left to the calling agent.
- A test exposed a **temporal leak**: `--as-of 2026-10-01` still returned Theo's 'name models by family' method, because one of its evidence items predated the cut-off while its wording came from later tstack evidence. `knowable()` is now strict: all cited evidence must be published by `as_of`.
- **Usability check (1 run, claude-sonnet-5-5 as consumer).** Scenario: set up review of agent PRs with only Anthropic and OpenAI available and same-day merges. The agent spotted that Theo's council needs three providers and Poteto's panel needs a Gemini seat. It chose a two-family panel with a capped loop and severity triage, cited 5 record ids, proposed a scaled-down cmp-0001 test, and produced a `record-decision` payload that validated without changes. One misreading: it said Poteto's panel runs at max effort, but her current defaults cap at xhigh. Attribution-wise it described the sources as 'low-confidence, self-reported' and claimed no endorsement.

**Verdict.** Useful enough to keep. Next: try the MCP route from a live Claude Code / T3 Code session in another repo. Measure whether `decide` changes decisions versus no tool on a set of real decisions, using logged outcomes. Make volatility and current-default details harder to misread (e.g. put the latest effective state first in each option).

## E4 — Engineering buckets and cross-engineer comparisons (2026-11-21)

**Question.** Does sorting decisions and methods into buckets of decision questions (1) make alignment and difference between engineers visible, and (2) improve retrieval?

**Setup.** `taxonomy/buckets.json`: 12 buckets and 18 questions, grown from the 27 existing decisions and methods. Every decision and method is tagged with `questions`. `comparisons/comparisons.jsonl` has 5 comparisons (`basis: inferred`), one per question where both engineers have records. New commands `buckets` and `compare`, plus MCP tools. Search text now includes the bucket and question wording and keywords. Context packs lead with up to 2 relevant comparisons.

**Coverage (Theo + Poteto).** 5 questions compared: review-who and model-defaults are `partially-aligned`/`context-dependent`, model-pinning `differs`, ask-or-decide and capability-distribution `partially-aligned`. 13 questions have only one engineer. Those are research targets, e.g. Theo on orchestration, Poteto on proof, autonomy limits and attribution.

**Retrieval** (`research/eval/retrieval-v0.json`, 10 hand-labelled queries, `run_retrieval.py`):

| | relevant record in top 3 | mean recall within top 8 |
|---|---|---|
| Before buckets | 8/10 | 0.67 |
| After buckets | 9/10 | 0.97 |

Comparisons attached to packs: plausible for 8/10 queries. One is spurious ("API throttling" got the capability-distribution comparison because a lexically matching MCP record ranked first) and one is borderline.

**Threats.** The same author (me) wrote the question keywords, the record tags and the query labels, so the gain is likely overstated. The labels need re-doing blind by someone who has not seen the taxonomy. Raw word-overlap scoring still favours long records: "autonomous agent reviews and merges its own PR" still ranks Poteto's orchestration records first.

**Verdict.** Keep. The taxonomy is cheap, validated (unknown question ids, comparisons citing untagged records and single-engineer comparisons all fail `validate`), and it already turned up one tagging inconsistency. Next: blind query labels; normalise scores by record length; test the comparison hypotheses, starting with cmp-0001 (reviewer setups on planted defects), which also covers cmp-0004.

## E3 — Held-out prediction, MCQ v0 (2026-11-21) — INVALID DESIGN

Details: `research/eval/heldout-mcq-v0.json`.

**Setup.** 6 decisions dated after the model's knowledge cutoff (June 2026), 4 options each. The baseline got no context. The context arm got `context --as-of <day before>` packs.

**Result.** Baseline 6/6, context 5/6. **No conclusion.** Threats:
1. The correct options were more specific than the distractors. The baseline's own reasons cite that specificity.
2. All six packs sat in one prompt, so a later question's pack exposed an earlier question's answer. The context arm noticed and used it.
3. n=6 with one run per arm.

**One useful signal.** The context arm missed Q2 by anchoring on the latest snapshot ("panels at high"). For an engineer who changes defaults within days (5 model-default changes in 2 months), a profile can pin the agent to a state that is already stale. Context packs should show how fast an engineer changes, not only the latest state.

**Next design (v1).** Open-ended prediction ("what will they do, and why"), graded blind by a different model family against a rubric from the held-out record. One question per prompt. Length-matched options if MCQ is kept. At least 20 items across both engineers, 3 runs per arm. Also an engineering-task arm: does the pack change the quality of a real decision, judged against later outcomes, not only whether it predicts the engineer?
