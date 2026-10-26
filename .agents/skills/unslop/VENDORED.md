<!-- trace: BRN-0003 REQ-0003 ARC-0003 IMP-0003 -->
Vendored from https://github.com/theclaymethod/unslop @ 17ed39c9d0b522f44190ff0c6233867eadee192a (2026-09-07), MIT licence.
Included: SKILL.md, references/, scripts/, presets/, assets/, evals/fixtures/silhouette/human_reference.json (needed by silhouette_scan.py), and the runtime pieces the mimic and structure-climb workflows call: evals/run_mimic_refine.py, evals/mimic_stats.py (added 2026-10-26 after Codex review on PR 6), evals/run_structure_climb.py, evals/fixtures/voice/impostors/ and evals/fixtures/climb/ (added 2026-10-26 from the same commit after Codex review on Capsuleer PR 5).
Left out: the rest of the evals/ suite, plans/, docs/, .github/ (repo maintenance only). To update: re-copy from upstream.

Local changes in Capsuleer: a trace comment per text file (data files are mapped instead, so they stay byte-identical); references/commands/mimic.md step 4 passes --impostors evals/fixtures/voice/impostors --seed 7, which voice_score.py requires and the upstream doc omitted. evals/mimic_stats.py treats zero-variance deltas as not improved, as its own docstring says (upstream declared a win).

The two evals/run_*.py helpers call `claude -p` by default to generate drafts; that starts a separate Claude session, which needs owner's OK unless it's part of an agreed pipeline. `--generate-cmd` with evals/fixtures/climb/mock_generate.py runs the climb without a model.
