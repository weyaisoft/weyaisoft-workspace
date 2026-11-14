# Vendored unslop

Source: https://github.com/theclaymethod/unslop at 17ed39c9d0b522f44190ff0c6233867eadee192a.
The source SKILL metadata and pinned README declare MIT. The upstream tree has no separate LICENSE file or copyright attribution; no new attribution is invented here.

This copy includes SKILL.md, references/, scripts/, presets/, assets/ and the runtime eval helpers/fixtures used by the writing workflows. Upstream maintenance evals and repository tooling are not included. Maintenance/contribution commands that require those files belong in an upstream source checkout, not this runtime copy.

Retained source-copy fixes: the mimic command supplies its required impostor fixture arguments; zero-variance score deltas are not counted as improvements. Source-project trace annotations have been removed. Fleet maps these resources as third-party directories instead of inserting project IDs into them.

The generation helpers can invoke separate model CLIs. Do not run those live modes without authorization for that pipeline. The fixture-driven generator is available for deterministic checks. Follow the target project's approved models, authentication and hidden-process policy.
