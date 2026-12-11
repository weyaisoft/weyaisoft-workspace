<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018 -->
# CAS manual

From the repository root, regenerate the manual from the catalogue and CAS frame capsules:

```sh
cargo run --offline -p capsule-compiler --bin capc -- manual --output packages/cas/manual.md $(find packages/cas/frame -maxdepth 1 -type f -name '*.json' ! -name 'text.en-GB.json' | LC_ALL=C sort)
```

Add `--check` after `manual` to refuse a missing or stale manual. The compiler reads the adjacent en-GB text table.
