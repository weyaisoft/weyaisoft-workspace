# Comparison brief (parallel curators)

Repo: `C:\Users\owner\E-Profiles` (Windows; Python 3.14, run with `-X utf8`; write files with the
file tool, not heredocs). Do not start subagents. Do not use memory about any engineer: use only the
records.

Read `docs/EVIDENCE.md` ("Buckets and comparisons"), `schemas/comparison.schema.json` and the
worked examples in `comparisons/comparisons.jsonl` (cmp-0001..0005).

For each question you are assigned:
1. `python tools/eprofiles.py compare <question_id>` shows every engineer's tagged decisions and
   methods with evidence URLs. `python tools/eprofiles.py trace <record_id>` gives full provenance
   when you need it.
2. Before comparing, check every record really answers this exact question. If a tag is wrong, do
   not compare it; list it under `mis_tagged` in your reply (do not edit records).
3. Write one comparison record per question with at least two engineers who truly answer it:
   positions (engineer_id, record_ids, stance in one sentence from the records, context,
   effectiveness_evidence only if the records state it), relation (`aligned`, `differs`,
   `partially-aligned`, `context-dependent`), shared, differences (variable + by_engineer),
   hypothesis, test_design (a concrete, scaled experiment that could settle it, or null if none
   makes sense), `status: "open"`, `result: null`, `basis: "inferred"`, `as_of: "2026-11-21"`,
   limitations. Different contexts often explain a difference better than different preferences,
   so say so. Superseded records count as history: prefer each engineer's current position and
   mention reversals.
4. Use the id range and file you are given. `python tools/eprofiles.py validate` must report no
   problems at the end (it checks that each cited record is tagged with the question).

Reply under 200 words: comparisons written, relations count, mis-tagged records, questions skipped
and why.
