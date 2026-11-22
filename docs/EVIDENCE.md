# Evidence, confidence, effectiveness and history

Three separate axes MUST be recorded:

## 1. Attribution and claim basis
- `explicit`: directly stated in attributable primary material.
- `observed`: attributable code/action demonstrates a choice, but its motive may be unknown.
- `inferred`: derived from other evidence; label as inference and explain alternatives.
- `disputed`: authorship, context or meaning is contested.
- `unknown`: insufficient material.

An implementation in a company or team repository is **not** automatically an individual's decision. Cite specific authorship, PR participation, comments or statements.

## 2. Effectiveness, NOT credibility
- `theoretical`: proposed, predicted or untested method.
- `observed`: method actually used, outcome not causally established.
- `validated`: reproducible outcome verified under described workload, environment, baseline and metrics. Scoped claim, NEVER universal.
- `failed`: negative result or criterion failure under documented conditions.
- `mixed`: conflicting or condition-sensitive outcomes.
- `unknown`: cannot assess efficacy.

Public acceptance or deployment is evidence of use, not validation. A performance claim needs artifacts, metrics, conditions and preferably repeatability. Record what exactly is proven and what remains conjecture.

## 3. Lifecycle
- `current`: most recently supported interpretation for specified context/as-of date.
- `historical`: past but not necessarily invalid.
- `superseded`: later replaced or revised by attributable evidence.
- `disputed`: conflicting/unresolved chronology or interpretation.

Life-cycle changes must link prior and newer IDs. **No overwriting history to erase contradictions.**

## Buckets and comparisons

Decisions and methods carry `questions`: ids from `taxonomy/buckets.json`. A record answers a question only if its choice would be a valid answer to that exact question. Bucket by the problem being decided, not by technology.

When two or more engineers have records for one question, write a comparison in `comparisons/comparisons.jsonl`: each engineer's position (record ids, stance, context, effectiveness evidence), the relation (`aligned`, `differs`, `partially-aligned`, `context-dependent`), what they share, each differing variable, a hypothesis and a test design. Comparisons are always `basis: inferred` and are E-Profiles' reading, not either engineer's view. A difference is a hypothesis to test. It never shows that one method is better until a test result is recorded. Different contexts often explain a difference better than different preferences, so record the context.

## Minimum reference

Every claim/decision/method/evolution event references one or more `evidence_ids`, except explicit research-gap records. An evidence record includes source id, canonical URL/permalink or immutable revision, attribution, dates, locator and citation-safe extract/summary.

## Provenance warnings

- Distinguish the original speaker from interviewer, commenter or narrator in transcripts.
- Distinguish PR author, reviewers, merger and actual code author.
- Detect reposts/syndication and deduplicate via upstream IDs/hash.
- Never claim the engineer endorsed an entire repository, talk or technology by association.
- Derived ratings/confidence must be transparent, revisable and never replace direct evidence.
