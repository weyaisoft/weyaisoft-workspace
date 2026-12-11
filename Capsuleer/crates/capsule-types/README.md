<!-- trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 -->
# Capsule types: Rust and TypeScript, generated from the schemas

The runtime and the app read capsule documents through these types, never hand-written copies (IMP-0007).
`generate.mjs` reads `capsuleer-schemas/schemas/index.json` and every schema it lists, and writes:

- `src/generated.rs`: the Rust types (serde), in the `capsule-types` crate;
- `ts/capsuleer-types.ts`: the TypeScript types.

Both come from one model of the schemas. Each schema is a module (Rust) or namespace (TypeScript) named after its
file: `capsule`, `app_image`, `value_types` and so on, with `core.schema.json` as `core_schema`. A module has a type
for the schema's root and one for each `$defs` entry. `Document` reads any document by its `schema` field:
`capsule_types::Document::parse(text)` in Rust.

The types carry structure: fields, which are required, closed objects, enums, constants and variants.
Presence is kept apart from null. In Rust an optional field is `None` when absent and `Some(..)` when present, so
an explicit null is `Some(Value::Null)` (or `Some(None)` for a nullable type) wherever the schema allows null. A
null where it doesn't is refused. A required nullable field must be present, even as null. In TypeScript the same
field is `name?: T`, with `| null` only where null is allowed. Patterns,
lengths, ranges and every meaning rule stay with the compiler (capc; `validate.mjs` is retired). A schema shape the generator
doesn't know (an `allOf`, say) stops it with the file and pointer, rather than being guessed at.

Rust integer fields use `Integer(pub i64)`. Plain integer literals retain the full i64 range. Decimal or exponent
spellings such as `1.0`, `1e0` and `10e-1` must be integral and within JavaScript's safe-integer range,
−(2^53 − 1) through 2^53 − 1; `-0` is accepted too. Fractions and values outside the applicable range are refused.
The existing serde_json dependency enables `float_roundtrip` so decimal spellings round correctly at that boundary;
`arbitrary_precision` remains disabled. TypeScript uses `number`. Broader checker number-range parity is separate work.

## Regenerate

After any schema change, run from the repository root and commit both files:

```text
node crates/capsule-types/generate.mjs
```

Never edit the generated files by hand. Running the generator twice on the same schemas gives byte-identical files.

## What the checks guard

- `node crates/capsule-types/generate.mjs --check` (the Traceability workflow runs it) fails when either committed
  file differs from what the schemas produce, or when two runs disagree. A schema edited or added without
  regenerating fails CI.
- `cargo test --offline -p capsule-types` reads every document in `capsuleer-schemas/examples/valid/` and
  `capsuleer-schemas/examples/app-image/valid/` through `Document`. It also shows three refused examples that fail
  only for structure failing to deserialise: an unknown field, a missing field and a value outside an enum.
