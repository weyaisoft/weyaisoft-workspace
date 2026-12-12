# read_file

Author: gpt-6.1-sol, on behalf of Owner/Author.

Manifest revision: 1. Skill revision: 1.

Read before editing. In v2, use the returned sha256 for edits and expected_sha256 for continuation. Offsets address the redacted UTF-8 snapshot; follow next_offset. A stale revision requires a fresh read.

Arguments and outcomes are defined by the schemas referenced in [manifest.json](manifest.json). Its executable example is a recipe; replace source and artifact digests with identities returned by actual reads. Parameter defaults and limits come from validated configuration.
