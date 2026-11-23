<!-- trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 ARC-0011 IMP-0009 TST-0007 -->
# Capsule compiler: S3 checks and app-image emission
<!-- trace: ARC-0011 IMP-0009 REQ-0023 BRN-0022 BRN-0024 BRN-0028 -->
<!-- trace: IMP-0008 REQ-0025 REQ-0026 -->
<!-- trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039 -->

This stage ports parse, schema checking, reference resolution, types, static logic,
text, family binding, catalogue evolution, ownership and access policy, test/trace
acceptance and confidentiality. `capc` makes every check `validate.mjs` made of a
world: it accepts the valid corpus world with exit 0 and refuses every refused example.
Ticket 2717 retired `validate.mjs` and the differential that compared the two, so capc is
the only checker. Below, "the reference" means the retired `validate.mjs`; its tables are
frozen in `src/reference.json` for the mirrored unit tests.

The schema baseline is `ce3189f87c9cb3f029cb53a91f7aa4bba234b917`, including
ticket 103's trace documents, logging and test capsules.

## Ported checks and command

Run from the repository root:

```text
cargo run --offline -p capsule-compiler --bin capc -- check [FILE.json ...]
```

The command reads the schema index and installed schemas, catalogue, themes and
shared valid-example world from `capsuleer-schemas/`. Extra documents are added
to that input set. `--schemas DIR` selects another schema directory;
`--world-revision N` accepts the reference command's non-negative safe-integer
range. The test harness uses
`--corpus-entry FILE` to replace a selected valid example once in its baseline.

Parse gathers all JSON/read failures across the inputs and schema set, including
the index. capc refuses nesting beyond 64 combined object/array levels
with `P_JSON_DEPTH` (the root container counts as level 1). Unpaired UTF-16
surrogate escapes in strings or keys use `P_JSON_SURROGATE`; valid pairs and
escaped backslash text remain accepted. Number literals that overflow a finite
double use `P_JSON_NUMBER_RANGE` with `JSON number exceeds finite double range`,
matching the reference. Numeric strings remain text, and underflow to zero
(`1e-400`) or a subnormal (`5e-324`) retains its existing behaviour. Round-trip float
decoding preserves finite values at the upper boundary too.
These checks run before JSON decoding,
including on schemas, catalogue documents and the index. Other syntax failures
use `P_JSON`. Any parse failure stops schema checking. Schema checking visits every
parsed document and gathers independent failures within each entry. It checks
the index, declared document tags, references and the reference checker's JSON
Schema keyword subset: types, const/enum, object and array constraints, numeric
and string bounds, patterns and alternatives. Reusable definition schemas do not
become world document types merely because their URI resembles a document tag.
The world-document list is exactly the reference's BY_SCHEMA list, plus its
special schema-index loader path. Installed app-image and renderer-contracts
documents are refused as world inputs with `S_DOCUMENT`.
`capc document-types` prints the same constant used by schema dispatch. Until
ticket 2717 retired it, the differential compared that set with the reference's
BY_SCHEMA keys in both directions. The schema-index loader exception stays separate.

Resolve collects declarations before checking their consumers. It checks duplicate
IDs and required catalogue entries; setting dependencies, replacements and policy
names; renderer and host type references; capsule types and pinned versions;
homes, group-transparent host acceptance and home cycles; family references and
member ID prefixes; component and variable targets; event, effect and error names;
state field names; and capsule endpoints in wires, flows and machine actions or
guards. One helper resolves explicit and type-inherited ops for every consumer.
Nested stored values are traversed by their declared descriptors to resolve refs,
menu settings and keymap targets; ordinary text fields remain data. Used menus
also resolve their linked menus. Migration destinations and required package
renderers resolve against the collected world.
Log levels resolve against the core catalogue. Tests and traces resolve their
program/script targets and revisions, referenced capsules and error codes. Trace
access entries and recorded step op names resolve too. A trace can't name a world
snapshot newer than the loaded one. A trace at the loaded revision names its exact
target revision; an older one may name any revision up to the current one. A change
set's trial world is the revision it produces, so its stored traces are older there,
and a trace it stores must record that produced revision (ticket 188). Port-dependent checks,
including trace value sources, remain with types; access permissions belong to policy,
execution expectations to acceptance, and redaction and secret provenance to confidentiality.

Each change set checks a private copy of the same base world. Resolve checks world,
replacement, stored and delete revisions, repeated touches and surviving uses of
deleted capsules, then resolves the resulting trial. A stale revision does not
prevent independent reference checks. Revisions use JavaScript numeric equality,
including integer aliases such as `1.0`. Supplying extra CLI documents drops the
baseline's example change sets, as the reference command does; they are not changes
already applied to the stored world.

A change set is checked as one unit, as the reference's `checkChangeSet` checked it, and
refused with every reason the phases reach. Ticket 179 had already ported the change-set
inputs and their private trial worlds: the envelope's shape, the base world revision,
each capsule touched once, replaced and deleted revisions, revision increments,
references a delete leaves dangling, traces stored only at the revision the change set
produces, and the proposed world through every check. Ticket 373 adds the reference's
split between the envelope and its puts. A malformed envelope is still refused outright.
When only a put's capsule fails its shape (the envelope checked with each capsule taken
as an object), that shape is refused and the sound puts are still checked: they alone
enter the trial world, its text keys and the revision and touch checks. The report then
holds the schema refusals beside the first refusing semantic phase's, and lists as
unchecked only the phases after that one (none when the sound puts pass). The delete check
also counts state-machine actions and guards as uses, which the reference's delete list
didn't; such a delete is refused at resolve either way, by the trial's unknown capsule.

Ordinary JSON equality preserves every object field, ignores object key order,
keeps array order and uses JavaScript's numeric equality for `1`, `1.0`,
`1e0` and signed zero. Types applies value-type descriptor defaulting separately.
The native regex subset covers the installed schema patterns; unsupported
keywords or regex syntax are refused explicitly. This is not a general
ECMAScript regex engine. Parser and schema parity are established for the
recorded corpus and supplemental probes.
Character-class escapes use JavaScript Unicode-mode semantics, including its
whitespace set. Pattern compilation failures carry `C_PATTERN_INTERNAL`;
they never become ordinary value mismatches. Cargo tests collect schema,
catalogue and reference value-format patterns to catch unsupported additions.

Each refusal is one JSON line with `phase`, a stable `code`, `capsule`, `path`,
`message`, `fix` and `nearest`. Document-level errors can have an empty capsule
id; nested capsule errors retain their id and field path. Resolve codes distinguish
unknown names, hosts, state fields and groups, duplicate declarations, target kinds,
home/family constraints and revision conflicts. Each has a suggested fix. Unknown
names carry up to three candidates ranked by UTF-16 edit distance and lexical tie
order, matching JavaScript, drawn from the catalogue and schema index in force for
that world, through one ranking helper (`nearest`). Refusals carrying catalogue
suggestions: `R_UNKNOWN_NAME` for every name resolve looks up (ops, events, effect
actions, types, settings, triggers, errors, renderers, log levels, capsules), with emit suggestions
only among logic-raised events; the confidentiality phase's `C_SECRET_EFFECT` (the
actions the secret lists); and, added by ticket 373, `T_UNIT` (the declared units),
`S_DOCUMENT` (the world document tags of the installed schema index) and the schema
refusal of a misspelt logic op (`S_ALTERNATIVE` on a capsule's op object, `S_ENUM` on
an op name, each worded `unknown op NAME` when the schema lists no such op): the loaded
core catalogue's ops that the installed capsule schema allows,
or in a core catalogue every op the schema allows, since its signatures are what is
checked. The places come from the schemas, by walking a document alongside its schema to
every value typed as the capsule schema's `Op` or `OpName`: a capsule's logic op and its
trace's step ops, wherever the capsule sits (alone, in a change set's puts, in a core
catalogue's or a package's capsules); a type's logic op, alone or in a core catalogue's
or a package's types; a core op signature's name; and a trace's step ops. A unit test
lists those places from the installed schemas and fails when one is added untested. Until
ticket 2717, the differential checked that every suggestion list the reference gave was one
capc gave in the same phase; capc also suggests where the reference gave none (unknown ops,
types, units and document tags).
Refusals exit with status 1;
argument errors use 2. The command writes no files and starts no child processes.

Types validates stored setting defaults, dependencies, type defaults, capsule values,
state defaults, consts and variables, explicit timeouts, fixed test data and current
public trace values. It checks scalar and recursive value descriptors, exact decimal
bounds and intervals, calendar dates and time values, styles/theme tokens, keymaps
and menus. Decimal comparison uses scaled i128 integers, preserving every supported
digit. Descriptor defaults are normalized recursively without changing ordinary data.
Integer reads share JavaScript Number semantics: limits and revisions accept equivalent
JSON spellings such as `1`, `1.0` and `1e0`. Unit tests compare the mirrored schema
keywords, key modifiers, reserved chords, stepping actions, event-wait and list-call ops, ordered
value kinds and design-token kinds
against the reference's, frozen in `src/reference.json`, including missing and extra entries.

Effective ops use the resolve phase's shared helper. The types phase derives catalogue
signatures and component/event/action/record/return ports, binds type variables,
checks directions and required/many flags, enforces shared compare input types and
units, checks unit dimensions for conversions and validates list component interfaces.
Unknown declared and bound ports include nearest-name suggestions.

Secret ports (ticket 282) bind only to their component's secret input of the same purpose, and a secret input bound to a readable port is refused (`T_SECRET_BINDING`), since it would put the secret into that value. On today's traces,
`secret_record` mirrors the reference's `secretRecord`: a record of a secret port names a handle, and a source other
than its own port, only where exactly one secret can arrive there (`T_SECRET_RECORD`). On older traces, the types
phase checks one thing. A record whose port or source no longer resolves, at a step a secret can reach under today's
wiring, is refused (`T_SECRET_UNRESOLVED`), and the trace must be rewritten or dropped. Away from secrets, such a
record falls under the redacted older-trace relaxation, checked by acceptance.

Logic checks wire endpoints, directions, types and units, required inputs, competing
writers and cycles without a stateful break. A wire with a secret on one side and a
readable value or another purpose's secret on the other is `L_SECRET_WIRE`, not a type
mismatch: it would put a secret into text or a number, or pass a value off as a secret. It validates script membership, exits,
catch overlap, reachability, cycles, finally coverage, loop-index scope and timer-start
dominance. Programs and scripts account for nested calls, loops, joined paths and
compensation effects. State machines check guards, actions, reachability, unguarded
cycles and work per event. Component-use cycles, physical node counts, use depth,
fan-in/fan-out, period floors and timeout ceilings use catalogue/type declarations
and the latest applicable system values. Step and time declarations remain bounded
by their value descriptors; these static checks do not execute a run or measure time.
Inherited operations retain their type's effect budget through the shared resolver.
Logic reuses the ports produced by types rather than deriving a second signature map.
Integer limits use the shared JavaScript-compatible reader; the copied branch-exit
table has a two-way reference check. Unchanged baseline diagnostics are cached
separately from each trial world.

Text resolves referenced keys against the base-locale (`en-GB`) catalogue, including
menus, settings, logs and errors. It checks duplicate declarations per locale;
change-set text updates replace entries in private trial worlds. Collection follows
the reference's capsule and trace boundaries: typed payloads remain ordinary data,
core op parameter descriptions are excluded, and traces contribute step logs only.
Non-family capsules require intent and description; those fields reject placeholder
prose and repeated intent/title or intent/description text. These checks do not apply
to catalogue prose generally. Missing keys include nearest-name suggestions. Tests
compare the copied key lists, base locale and placeholder rules with the reference.

Stage six adds separate `family` and `catalogue` verdicts after text. Family members
must use a type that makes members and match its declared binding kind; they inherit
the family's intent and description through text's existing member exemption.
Resolve retains family lookup and member prefixes, migration targets and required
package renderers, so these checks are not duplicated.

Catalogue checks setting versions, the last declared setting ledger, per-layer and
per-subject migration chains and one-version migration steps. It reports the first
missing catalogue migration link without walking an arbitrarily large version range. A
catalogue at a version the ledger records must match that record's SHA-256 of its canonical
JSON (`E_CATALOGUE_UNSTEPPED`), so a setting added or revised without raising the version is
refused; an unrecorded version, such as one a change set steps to, isn't compared.
Package settings, units, events, effects, types and capsules must use their namespaces;
package events are logic-raised and package types declare their renderers. Package
capsules must be owned by their package: this membership rule is included here,
while general ownership and access policy run in the policy phase. Trials check surviving
or replaced package capsules by id. Every version read uses the shared integer
helper. This phase introduces no mirrored constant tables.

Stage seven adds a `policy` verdict after catalogue evolution. The ownership/access
boundary covers known policy keys and precedence (setting, group, wildcard, then
off), locked/off capsule and stored-value writes, allowed scopes and subjects,
logic types keeping logic enabled, contextual menus/keymaps and app-wide trigger
conflicts. Menus validate linked types, cycles, depth, display modes, scopes and
declared style parts. Resolve retains unknown policy keys; types retains keymap
value/action compatibility; logic retains local variable placement, binding and
change-trigger audience, local state reads/writes and the one-script writer rule.
Package ownership remains catalogue membership. These checks are reused rather
than repeated in policy.

Trace access names exactly the target's possible reach: descendants and called
components, plus external variables, wire sources, state owners and change-trigger
data reads. It includes the target, recorded capsules and value sources. Both trace
documents and trace capsules use today's world, even for older recorded revisions.
Unknown access names remain resolve refusals. Tests compare the schema-derived
group list with `GROUPS` in both directions and guard the mirrored menu-depth limit.
The phase reads no integer-valued schema fields.

Stage eight adds an `acceptance` verdict after policy, without executing tests or
resolving real effects. Test capsules declare fixed bindings and script triggers
once, covering all bound ports, and stub every effect and emit throughout the target
call graph. Tests require a meaningful output, exit, error or program-verdict
expectation. Expected exits belong to the target and agree with any effect stub;
null exits require a terminal step or an error. The phase checks duplicate stubs,
trigger ownership and script/program distinctions.

Trace steps belong to the target's current component graph and name their effective
ops. Outcomes name declared exits, and logs match the step's level/message key.
Older traces relax changed port/value and exit shapes only when those records are
opaque; both outcome fields are redacted together. Current trace shapes, fixed
input/output/stub values and signal occurrences remain types checks. Target and
snapshot revisions, known capsules/ops/error codes/log levels remain resolve checks;
access sets remain policy checks. Unresolved provenance near secrets remains in
types. Acceptance reuses the value validator and logic's catalogue-derived exits;
it introduces no mirrored constant table. Revision reads use the shared integer
helper. Component traversal indexes children before following homes and calls.

The stage-eight local differential completed in 33.52 seconds with zero disagreements
across ten verdicts, including 72 corpus and 44 supplemental acceptance agreements.
`cargo test --offline` took 38.98 seconds including compilation. Every existing
corpus entry and supplemental probe is retained; six focused acceptance probes
exercise missing stubs, duplicate bindings, empty expectations, changed ops and
older outcome shapes.

Stage nine adds a `confidentiality` verdict after acceptance, the last check; the
remaining-checks stop is gone, and a world no phase refuses is accepted (exit 0,
`PASS N documents`). It ports, from ticket 332's audit:

- The program-counter label (`confidentiality` and `machineDecision` in the reference): one
  monotone dataflow over ports, state, settings, events, each step's pc, decision and
  term, and one decision node per state machine, so its work grows with edges, not paths.
- Secret effect reachability (`C_SECRET_EFFECT`): a handle reaches only the effects its
  secret lists, judged per use from the types phase's `secret_flow` and its
  per-component summaries (ticket 326), not by walking call paths.
- Trace redaction: steps reached through a redacted outcome, and confidential decisions
  recorded twice (`C_TRACE_PATH`); outcomes redacted whole and confidential outcomes
  redacted (`C_TRACE_OUTCOME`); secret or derived values redacted (`C_TRACE_VALUE`).
  Logs are trace steps and get the same checks.
- Older traces' secret records (`C_SECRET_RECORD`), through types' `secret_record`
  with the older-trace revision relaxation (a handle may name an earlier revision,
  never a later one).

Already ported before this stage and reused: today's trace records' secret metadata
(`T_SECRET_RECORD`) and unresolved provenance near a secret (`T_SECRET_UNRESOLVED`) in
types; older outcome and port shapes in acceptance. One helper (`Labels::must_redact`)
decides whether a record must be redacted for both phases, so an older record that had
to be redacted is refused for that, not as a changed port shape. Nothing is computed
twice: types hands on the per-use provenance it already built (`Typed`), so
confidentiality reads it rather than rebuilding it, and each world's labels are built
once, by whichever of acceptance (only for older traces) or confidentiality needs them
first, and shared. The labels graph numbers its nodes as they're first named, keyed by
names borrowed from the world, so no node or edge copies a string. Mirrored constants
(the press gesture, the change event and the component kinds) have a two-way parity
test; `EVENT_WAITS` is shared with types. Revision reads use the shared integer helper.

The stage-nine differential compares eleven phase verdicts and the whole verdict
(`accepted`: the reference reports nothing, capc refuses nothing), with zero
disagreements: 397 corpus entries (53 valid, 344 refused) and 226 supplemental cases.
Eight focused probes cover half and open outcomes, a decision recorded twice, an older
trace naming a later secret revision (and its accepted control), and derived values
recorded open today and on older traces, one with an ill-typed value.

Timing on the linux-host host, which gives the harness two workers: main's unchanged
differential took 59.7 seconds; round one took 61.0, 62.4 and 62.76 (under Cargo)
seconds; with the reuse above it took 61.4 seconds, and the timing under Cargo is
reported with the ticket. There the phase was never the cost: across a whole run its
own work is 1.58 seconds over 204 worlds (about 7.7 ms each, against 13 ms for the
string-keyed labels alone in round one, plus a rebuilt provenance and, in older and
change-set trials, a second labels pass). Change-set trials dominate the run: each
re-resolves and re-types its whole trial world (34 and 38 ms in a debug build),
together about 15 of the corpus's 35 native seconds. The lead's PC measures the
budget.

## Widening joined documents

`capc widen [--write] [--schemas DIR] [FILE ...]` (issue 985, ARC-0007 point 11) checks the world the baseline and the
files make and, while a join is refused, raises the narrower side to the wider (`src/widen.rs`): it reads every join
the check reads (wires, bindings, declared ports against their op's signature, ports sharing a type variable, a list op
and its per-item program) in a copy of the world with the catalogue as written, raises the type where it is written to
what the other side carries, copying a named limit as named, repeats until nothing moves, and checks again
(`widen_documents` in `src/lib.rs`). A raise only moves a maximum up or a minimum down, and a capsule keeps its revision.
It prints each capsule widened; `--write` rewrites each changed file in its own layout. A side the catalogue or a capsule
type fixes isn't widened, so its refusal is printed and nothing is written. The store's core adoption runs the same
widening on its own copies.

## App image and source map

`capc emit --output target/app-image.json [--schemas DIR] [FILE ...]` checks the same
snapshot as `check`, then writes canonical UTF-8 JSON with one closing line feed.
The source map is embedded: compiled ports, settings and layers, graph nodes,
wires, edges, states, transitions and text entries carry their source pointers.
Declarations remain exactly as written. Residual capsule references are walked by
their declared value types and pinned; ordinary data that happens to look like an
id remains data. Family intent and description are expanded without replacing a
member's title. Renderer ids come from the type. A capsule's capabilities are the
sorted ids of the core catalogue's `actions` it accepts: those whose every argument
has allowed values for it, so `set` and `reset` when its type has a setting at
policy on, and neither when the type turns every setting off or locks it (ticket
2748). The allowed values stay in the image's settings and the catalogue.

Settings carry the six ordered layer descriptors and lock/scope closures, rather
than a stored resolved-value cache. The shared/personal/override stores remain
runtime inputs. Programs receive deterministic topological evaluation orders
(stateful inputs break current-evaluation dependencies); scripts retain all flow
edges, catch filters, data wires and cleanup entries; machines retain states,
actions in run order, priority-sorted transitions, guards and owned nodes.
Text tables include locale and package declarations. Catalogue versions and the
digest of the image's declared-value schema dependencies identify the contract.
Schema, catalogue, type and package references use names, never list positions.
Canonical ordering uses UTF-16 keys and ECMAScript number spellings. Exact decimals
stay strings, and secret declarations retain handles, never secret values.

Emission requires the complete checker to accept. A refusal exits 1 with the usual
diagnostics and leaves the output absent or unchanged. An argument or output I/O
error exits 2. Parent directories must already exist. The library's `emit` function
returns the same bytes; sessions retain an emission snapshot only when requested.
Queued change sets are checked proposals; emission describes the loaded declarations,
and does not apply or save those proposals.

With confidentiality ported (ticket 353) the remaining-checks stop is gone, so emission
now runs once every check passes. The whole valid corpus passes every check but is
refused at emission: the image schema's `Port` has no `secret` field, and
observability's confidential ports carry `"secret": true` (`E_EMIT_SCHEMA` at
`$.capsules.observability.branch_script.ports[0]`). That gap between the capsule and
image schemas is left for its own ticket, since dropping the flag would lose a
port's confidentiality. Emitted alone (catalogue, core and one example), 22 of the 53
valid examples emit an image, each passing capc's own image-schema check before it is
written; observability.json is refused for the same `secret` field, and the other 30
are refused before emission because, alone, they lack declarations other examples
supply. Direct phase tests still build worlds without bypassing the CLI gate:
alerts/errors, programs/loops/families, machines, packages and secret handles. They
check the image schema, source targets, typed pins, locks, reference digest parity,
repeat determinism and reversed document loading. CLI tests verify refusals preserve
an existing file.

## Capability matrix
<!-- trace: BRN-0017 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0050 ARC-0023 IMP-0028 -->

To regenerate `capsuleer-schemas/matrix/` (`types.json`, `contains.json`, `drives.json`
and `report.json`) after a schema or catalogue change, run `capc matrix`. To refuse
when the committed files differ, run `capc matrix --check`; each file that differs is
named on stderr, and exit code 1 means refused. `--schemas DIR` picks another schemas
root, and `--output DIR` another matrix folder (by default the root's `matrix`). The
complete checker must accept the baseline first; otherwise it refuses with the usual
diagnostics.

A contract error (a catalogued event no type can raise, or an action with no help)
refuses both commands. Discovery gaps are counted and listed in `report.json`. Ports
come from the types phase. Each capability probe (can a type emit an event, can a
script type hear it) checks a trial world with every compiler phase. For the current
schemas the output is byte for byte the committed matrix, which `matrix.mjs` wrote until
ticket 2685 retired it; `tests/matrix.rs` checks the committed folder and a changed copy, and
CI runs `capc matrix --check`.

## Ported schema tests

The JavaScript suites that ran on the retired validate.mjs (`capsuleer-schemas/app-image.test.mjs`,
`renderer-props.test.mjs`, `matrix.test.mjs` and, since ticket 2685, the rest) are cargo tests in `tests/`. They use the same fixtures, with
compiler coverage and helper-only coverage distinguished below. A world a test edits is given to
`Session::from_documents` as documents, and each probe is a
world the compiler checks. Images and contracts are checked by `Schemas::check_image` and `Schemas::check`, and values
by the compiler's value checker (a probe setting and capsule, as the JS suite does). Matrices come from
`Session::matrix`.

| JS check | Rust test |
|---|---|
| app-image: image `Port` slots and `secret`, `DeclarationFields` names exactly the capsule fields, declaration `$ref` | `app_image::the_image_schema_carries_every_capsule_field` |
| app-image: a future capsule field is refused today, carried once the capsule schema has it, flagged until listed | `app_image::a_future_capsule_field_is_carried_once_the_capsule_schema_has_it` |
| app-image: KIND_SCHEMAS (keymap, menu and style values checked against keymap, menu and design) | `emit::tests::value_schema_dependencies_match_reference` (unit test; against the reference's schemas frozen in `src/reference.json`) |
| app-image: each valid image is valid, canonical, its world is valid, and built_against, pins, capsules, declarations, renderers, port order and flags, sections, wires, flow, transitions, sources and families hold | `app_image::each_valid_image_holds_exactly_its_world` |
| app-image: deletion probes observe only references `ResidualReferences` lists | `app_image::deletion_probes_observe_only_listed_residual_references` |
| app-image: schema_index ignores unused schemas, follows a capsule, menu or keymap major version, ignores type-shaped data | `app_image::the_schema_index_follows_the_schemas_an_image_uses` |
| app-image: prose needs no pin; a typed setting value, a keymap target setting a capsule-typed setting and a ref in a list of records are refused without their pin and pass once pinned | `app_image::residual_references_need_pins_by_declared_type` |
| app-image: each refused image fails for its reason (not the unedited image) and passes once fixed | `app_image::each_refused_image_fails_for_its_stated_reason` |
| renderer-props: the table is a const; both tables and their defaults are valid; one contract per catalogue renderer at its version; synthetic contracts | `renderer_props::the_contract_tables_cover_the_catalogue_renderers`: compiler schema checks; helper-only table/catalogue comparisons and default-to-value-type wiring |
| renderer-props: every example capsule's props pass its renderer's contract | `renderer_props::every_example_capsule_passes_its_renderers_contract`: helper-only contract enforcement on compiler-emitted declarations |
| renderer-props: valid props resolve with defaults; refused props fail for their reason | `renderer_props::props_examples_pass_or_fail_for_their_stated_reason`: helper-only unknown/required prop checks and default resolution; values checked by compiler setting probes |
| renderer-props: refused contracts fail for their flaw and pass once fixed | `renderer_props::refused_contracts_fail_only_for_their_flaw`: compiler schema checks; helper-only default-to-value-type wiring and closest-branch selection |
| matrix: deterministic, current, every type, event, op and effect, no unwitnessed op, empty action columns, stale bytes refused | `matrix_views::generation_is_deterministic_and_complete`, `matrix::the_committed_matrix_is_current` |
| matrix: each op form fed an event receives it, emit doesn't, machines receive exactly their transitions' events, gaps | `matrix_views::every_op_form_the_checker_feeds_an_event_receives_it` |
| matrix: a transition makes a machine a receiver, probes keep a type default's dependencies, a version-2 script type is listed, a gap doesn't fail `--check` | `matrix_views::an_edited_world_lists_what_the_checker_accepts` |
| matrix: the menu-default world is valid, a failed setup is refused, a version-2 pairing passes | `matrix_views::edited_worlds_check_as_the_matrix_probes_need` |
| matrix: port groups, and wire probes accepted or refused for joining different types | `matrix_views::port_groups_pair_only_what_the_checker_accepts` |
| matrix: containment probes, an event/trigger pairing, an unknown event | `matrix_views::containment_and_event_pairings_agree_with_the_checker` |
| matrix: a schema change updates the matrix; an action with no help fails `--check` | `matrix_views::a_schema_change_updates_the_matrix_and_a_contract_error_fails_check` |
| matrix: an event no type can raise is a contract error | `matrix_views::an_event_no_type_can_raise_is_a_contract_error` |

Each refusal assertion uses the same edited input as the JS test, with its expectation derived from that input, and
each has a control that isn't refused: the unedited image, the fixed image or contract, the same renderer's valid
props, or the probe the JS test accepts. An image's pins are checked against what its own declarations need: each
declaration that differs from its world is put back into the world, and the compiler's emission of that world gives
the declaration's residual references and their targets' revisions (its emitter is the one implementation of
residual references). The helper therefore reports a missing pin for an edited declaration, as in the JS test;
this is not a compiler refusal of the supplied image.

Where the compiler words a reason differently, the tests assert its wording:

- "matches 0 of oneOf" (or anyOf) for "matches none of oneOf".
- "unknown field default" for `unknown field "default"`.
- "does not match <pattern>" for `"Logic Graph" does not match` (renderer-id-shape): the pattern, not the value.
- "value is not a declared choice" for `"loud" is not one of plain, strong` (value-out-of-range).
- The world refused for the missing `matrix_probe.extra_menu`, for the reference's "invalid matrix probe setup": the
  compiler checks the world before it probes.

The compiler reports a failed `oneOf` at the union, without the closest branch's failure that the reference named
beside it. For `setting-missing-layer`, `no-props-unstated`, `required-with-default` and `unknown-value-type` the
tests ask the compiler's checker for that branch's failures (`support::closest_errors`) and assert the JS reason
there. Only `confidential-ports.json` is byte for byte the compiler's emission; the other committed images are
trimmed, so each is checked as an image of its world. The matrix tests that only read the matrix read the committed
files, which `matrix::the_committed_matrix_is_current` and the generation test show capc generates.

Gaps, where the compiler doesn't do what the JS check checks:

- Renderer-contract enforcement is helper-only. `renderer-props.test.mjs`'s `checkProps` assertions for every
  example capsule and the valid/refused props fixtures are ported through `renderer_props::check_props`, which
  creates unknown-prop and missing-required-prop errors and resolves omitted optional inputs itself. This includes
  `table-columns-prop.json`, `chart-series-prop.json`, `setting-field-setting-prop.json`,
  `missing-required-prop.json`, and the resolved/default comparisons in `sample-label-all.json` and
  `sample-label-defaults.json`. Passing these tests does not establish that `capc check` enforces contracts:
  QA's direct check accepted the props from `table-columns-prop.json` on a valid `rooms.main` replacement.
- Renderer value/default validation is composed coverage. For `renderer-props.test.mjs`'s valid contract
  tables, supplied prop values (`wrong-value-type.json`, `value-out-of-range.json`) and refused contract
  `default-wrong-type.json`, `check_props`/`check_contracts` select the contract's value type and value/default;
  `support::value_errors` then asks the compiler to check a synthetic setting. The value diagnostic comes from
  the compiler, but applying that value type to a renderer prop or default is helper-only. Contract table/catalogue
  membership and version comparisons in the JS table assertions are also test assertions, not compiler enforcement.
- Image-side pin checking (app-image.test.mjs `pinErrors`, used by the valid images, the residual reference cases
  and `missing-residual-pin`): the compiler has no check of a given image's pins against a world. The tests compose
  one from emission, as above. `app_image::pin_errors` creates missing, wrong-revision and extra-pin errors itself.
- Closest-branch details for app-image.test.mjs's `setting-missing-layer` and renderer-props.test.mjs's
  `no-props-unstated`, `required-with-default` and `unknown-value-type`: `support::closest_errors` selects the
  branch in the helper. Individual branch failures are compiler diagnostics; selecting and adding those details
  to the aggregate refusal is helper-only.
- A new keymap major version leaving an image without keymap values unchanged: every world carries core's
  `keymaps.default` bindings, so no valid world lacks a keymap value. The rule is covered by
  `emit::tests::digest_tracks_declared_value_schemas` on kind sets, and the menu case is tested both ways.
- The KIND_SCHEMAS harness checks (sample line endings, restoring `Map.prototype.get` after a throw) test the JS
  observer itself; there is nothing in the compiler to port.

The remaining `tests/support` helpers load or edit fixtures, construct worlds/probes, format actual compiler
diagnostics, or compare JSON. `canonical` is a test-side serializer for fixture/output comparisons, not a compiler
API. Matrix probes use `Session::check_documents`; matrix contract refusals come from `Matrix::contract_errors`
and stale-file checks from `Matrix::differences`. Their `status` helper concatenates those compiler results and
does not invent refusal reasons. These ports add no renderer enforcement to the compiler.

Two compiler changes serve the tests: `Schemas` is exported (the same line ticket 457 adds for the runtime), and
`Schemas::check_image` is public, because checking whole images with its pattern cache takes the refused-image test
from 57 to 9 seconds in a debug build. On linux-host the ports add about 64 seconds to `cargo test --offline`:
`app_image` 20.7 (the edited residual reference cases each emit their world), `renderer_props` 6.6 and
`matrix_views` 37.0, most of it four matrix generations of about 16 seconds each.

## Differential results and regressions

Ticket 2717 deleted the differential (`tests/differential.rs` and `differential.mjs`) with `validate.mjs`; this
section records what it measured while capc was ported. `capc corpus` (`tests/corpus.rs`) now checks every example
against the refusal `capsuleer-schemas/examples/expect-capc.json` pins, and `tests/parse_limits.rs` keeps its
parse-limit probes.

`cargo test --offline` ran native unit tests and the differential
integration test. Node executed the reference checker only in the test harness.
It compared parse, schema, resolve, types, logic, text, family, catalogue, policy, acceptance and confidentiality
verdicts separately, and the whole verdict; it did not treat a semantic refusal as a schema refusal. A
reference diagnostic that no phase claimed made the whole verdicts disagree, so capc couldn't accept a world
the reference refused.

Ticket 373 adds two comparisons. When only change sets fail their shape, the reference's
reasons beyond the shape errors give the semantic verdicts, and capc's refusals beyond
the schema phase give its own. Five probes put a shape-failing put beside a sound put
that is stale, of an unknown type or unit, or sound, plus one with a malformed envelope.
Every nearest-name list the reference gave in the refusing phase had to be one of capc's in
that phase: 15 corpus and 3 supplemental lists agree.

The current corpus agreement counts are printed by the differential below each
run's source fingerprint. Parse failures skip schema checking, and schema failures
skip resolve. A refused example can pass the ported phases when its problem belongs
to a later phase.
The stage-six run has **383 parse, 381 schema, 350 resolve, 307 types, 184 logic,
93 text, 82 family and 82 catalogue agreements, zero disagreements**, covering
49 valid and 334 refused examples. The differential took 36.85 seconds locally;
`cargo test --offline` took 39.62 seconds.
The focused dispatch check can be run with `--document-types-only` in place of
`--probes-only` in the command below.
The test prints supplemental agreement counts for each phase. Probes verify the 64/65-level boundary for
arrays and mixed containers, the review's deeper input, paired/unpaired
surrogates, escaped string content, malformed JSON, closed
document tags, phase cutoffs, all failing entries, capsule IDs and paths,
deterministic diagnostics, CLI argument refusals, reference channels, ordered name
suggestions, independent failures in one phase, trial isolation and revision aliases.

Parse and schema corpus checks are batched because those phases have no cross-document
dependencies. The harness keeps one `capc check-batch --schemas DIR` process for
sequential repeat and isolation controls, and up to eight independent workers,
bounded by available CPU parallelism. The pool runs secret probes and the other
independent supplemental groups, then reuses its sessions for the corpus. Every
probe still checks its own world; scheduling does not combine or remove cases.
Each stdin line is JSON `[inputs, world_revision]`,
where inputs is an array of paths; each stdout line is a report with `refusals`,
`skipped` and `documents`. Exit 0 means the stream was processed; each report still
refuses at the first failing phase, or has no refusals when the world is accepted. Malformed requests
exit 2. Schemas and the parsed, schema-checked baseline are an immutable session
snapshot. Each trial gets independent documents and resolve worlds; failed edits
cannot affect later requests. Restart the session to pick up baseline or schema edits.
The native types phase reuses unchanged baseline diagnostics and memoizes identical
descriptor/value checks within one world, rebasing refusal paths for each caller.
Trials receive separate caches. The reference likewise clones a loaded baseline and reuses its unchanged diagnostics
when only change sets are queued; every trial still runs through `checkChangeSet`.
The native/reference pair for one trial can run concurrently. Each pooled worker
handles one trial at a time and takes another when it finishes. Refusals are compared
immediately; results are counted and printed in source order. A disagreement stops
all workers and prevents further trials. Every worker checks its baseline again
after the corpus to verify trial isolation. All valid examples share the checked baseline.

The differential budget is **under 50 seconds on this PC** (the lead's decision
differential_budget), checked twice under `cargo test --offline`. Ticket 324's unmodified baseline at `a0a1672` took 55.06
seconds on this PC. Node's CPU profile recorded 35.94 seconds idle, 4.60 seconds
in synchronous child processes, 4.25 seconds in structured cloning and 2.29 seconds
in the reference's `meaning`. Native waits dominated; scheduling independent
supplemental trials through the existing pool avoids changing compiler checks.
With that scheduling, two Cargo runs completed the differential in **34.96 and
35.11 seconds**, with zero disagreements (total Cargo times: 43.62 seconds with
compilation, then 37.82 seconds). Before and after, corpus agreements were
394/390/359/316/187/96/85/85 and supplemental agreements were
204/186/160/122/46/41/38/37, in parse/schema/resolve/types/logic/text/family/catalogue
order. All 51 valid and 343 refused corpus entries remain covered.

Round three's local profile of the sequential harness took 63.14 seconds. Native
batch checks used 54.59 seconds and reference verdicts used 10.84 seconds; those
times overlap. Node's CPU profile recorded 45.27 seconds idle, so the corpus now
runs across independent native sessions. The profile groups complete trial-check
time by the first refusing phase, rather than measuring phases in isolation:

| First refusal | Native seconds | Reference seconds |
| --- | ---: | ---: |
| Parse | 0.197 | 0.004 |
| Schema | 1.644 | 0.026 |
| Resolve | 7.283 | 2.408 |
| Types | 17.437 | 3.828 |
| Logic | 14.234 | 2.583 |
| Text | 2.220 | 0.341 |
| Remaining checks (since ported) | 11.574 | 1.649 |

On the same machine, the queued worker run completed the differential in 35.11
seconds (`cargo test --offline`: 38.31 seconds). Corpus agreements remained
383/381/350/307/184/93 and supplemental agreements 114/102/77/39/28/23 in
parse/schema/resolve/types/logic/text order, with zero disagreements.

An earlier types-stage Windows run of `cargo test --offline` took 57.003 seconds, including a
52.24-second differential: 382 parse, 380 schema, 350 resolve and 307 types corpus agreements,
with zero disagreements. The missing state-change-trigger `ref` probe also passes;
both state and variable triggers require a capsule identity before field checks.

The JavaScript reference still has one semantic pass, so the harness
projects its actual diagnostics onto the resolve, types, logic, text, family, catalogue, policy, acceptance and
confidentiality rules listed above. Compound flow and guard errors count as resolve only when their capsule identity
is missing. Package ownership is classified with catalogue membership. This classification
uses messages and the trial world, never fixture names, `expect.json` or Rust verdicts.
The harness stopped on its first disagreement, and `--probes-only` ran the supplemental checks alone.
Temporary probes use a fresh system temporary directory, removed afterwards.
Child processes are hidden on Windows.

Findings fixed in Rust:

- The differential's abstract-document probe found that
  `capsuleer/value-types@1` was accepted by deriving a schema URI. The checker
  now selects schemas by their declared document tag.
- A focused unit regression found that serde_json's representation distinguished
  `1` from `1.0` in const/enum checks and nested uniqueness. Recursive
  JavaScript-compatible numeric equality fixes those checks.
- Main's NamedPointer schema uses negative lookahead to refuse numeric JSON
  Pointer segments. The native subset now supports positive and negative
  lookahead as zero-width assertions; tests cover pointer escapes, numeric
  segments and non-consuming matches. Lookbehind, named groups and unsupported
  escapes/backreferences remain explicit errors.
- The installed app-image and renderer-contracts schemas were inadvertently accepted
  as world documents. Restricting dispatch to BY_SCHEMA fixes both; the differential
  supplies their real documents as refusal probes.
- Resolve comparisons must preserve numeric aliases in type pins and revisions.
  Focused change-set probes cover this independently of schema numeric equality.
- Review found that the stage-one document list missed the trace type added on
  main by ticket 103. Trace dispatch and the new resolve rules are now covered by
  both the current corpus and focused probes. The bidirectional document-type
  check runs before the corpus so a newly accepted or rejected type fails quickly.

The Traceability workflow builds and tests this crate offline after setting up
Node. It uses the Rust toolchain supplied by the Ubuntu runner and the vendored
Cargo sources. A pattern added to an installed schema is audited by the native
tests; until ticket 2717, a disagreement in any phase verdict or the whole verdict failed the differential test.

Review found two additional parse disagreements: serde_json refused deep input
and lone surrogate escapes that JSON.parse accepted. The lead resolved the
unspecified input limits by requiring both checkers (capc and the reference, before
it was retired) to refuse lone surrogate escapes and nesting beyond 64 containers.
That change applied the contract in both checkers, added refused examples and checked valid boundary cases. No schema
definition changed. Semantic questions remain for their own stages.

## Native image emission cost (ticket 395)

Image validation now reuses compiled patterns and their results, and successful
checks of flat referenced records such as source entries. The cache belongs to
one image check and keys records by schema, reference base and value. Refusals
are checked at each use so their capsule, path and internal pattern errors stay
intact. Ordinary world checks use the existing uncached path. Nothing persists
across worlds or schema changes.

Canonical encoding writes into one buffer rather than allocating a string for
every subtree and joining copies. A counting pass through the same encoder sizes
the buffer exactly; UTF-16 key order, JavaScript number spelling and escaping are
unchanged. The emitter collects sorted settings and capsule maps in bulk, avoiding
the partially occupied B-tree nodes left by successive sorted insertions. No image
field or schema contract changed.

### Scaling table

The before columns preserve [ticket 375's release measurements](../../tools/worldgen/results-5bfe832.md)
at `5bfe832`; they are not new measurements. The after columns come from the
unchanged `tools/worldgen/time.py`, run on `windows-host` on 2026-10-28, starting
at `07:57:13Z`, with seed `cas-s4`. This is the ticket 395 working tree based on
`e60ebf57390979a701676153e3a70d823469cca1`, built with
`cargo build --release --offline -p capsule-compiler --bin capc`. The measured
executable's SHA-256 is `a000f98da2fb8f9fb52b8e9b6daff651a3310a964190c8d9df3f34bd4dec4c96`.

Each row uses three fresh processes, run serially with other checks in this seat
idle: median wall time and maximum Windows peak working set, sampled every 10 ms.
Emit includes world loading/checking, image construction, image schema validation,
canonical encoding and writing. Sizes include the generator's baseline. The tool
also validates every generated world with the reference checker. These are native
Windows measurements, not browser or Fork module measurements.

| Capsules | Workload | Before s | Before MiB | After s | After MiB | Image bytes (unchanged) |
|---:|---|---:|---:|---:|---:|---:|
| 500 | check | 0.234 | 30.2 | 0.224 | 29.7 | — |
| 500 | emit | 6.867 | 71.4 | 0.603 | 66.1 | 3094665 |
| 1,000 | check | 0.359 | 42.7 | 0.338 | 42.8 | — |
| 1,000 | emit | 15.407 | 131.8 | 1.032 | 119.3 | 6751086 |
| 2,000 | check | 0.644 | 68.7 | 0.633 | 68.5 | — |
| 2,000 | emit | 32.747 | 251.4 | 2.007 | 226.2 | 14163628 |
| 2,000 | check+ten | 0.853 | 101.4 | 0.948 | 101.3 | — |
| 5,000 | check | 1.688 | 143.9 | 1.672 | 143.5 | — |
| 5,000 | emit | 87.083 | 605.9 | 5.508 | 545.6 | 36459351 |
| 10,000 | check | 4.254 | 271.3 | 5.354 | 270.8 | — |
| 10,000 | emit | 173.589 | 1144.0 | 16.151 | 1074.9 | 73386735 |

At 2,000 and 10,000 capsules, emit's peak is respectively 3.3018 and 3.9697 times
check's, calculated from the unrounded byte counters. The individual emit times
were 1.979, 2.007 and 2.009 s at 2,000, and 17.015, 16.151 and 14.901 s at 10,000.
All meet the ticket's time limits; the larger world's memory margin is narrow.
`check+ten` includes loading/checking the base and its ten-replacement trial.

Every saved input hash agrees with the original run, and every emitted image hash
agrees both across the three runs and with the original compiler:

| Capsules | Image SHA-256 |
|---:|---|
| 500 | `4a2399c658c7d5e9001d7d1c10f5cf46fc505a7057fff5e0c42c4aca14b1709e` |
| 1,000 | `6c1e025d08c52401f24569f0b52b826611033a8fec85e7a71ff59836e2bf982f` |
| 2,000 | `c7fa9bf8a77814f0e200c109f996920896d8b848904963ef0171be1e7992c1c5` |
| 5,000 | `26e830abf067c6503d8c2aaca8f1d4e0ac06c2cebb0221b1601d84b6940d16e0` |
| 10,000 | `57371fa6feb7048e707595e6315e6423a6ed3cf5dc1a4c8117caf3c7170aa7c8` |

### Where the time and memory went

Separate fresh-process profiles at 2,000 capsules bracketed the source collection,
port resolution, capsule/graph construction, schema digest, image schema check and
canonical encoder with `Instant` and Windows `K32GetProcessMemoryInfo`. The before
profile uses the original schema checker and recursive canonical encoder; the
after profile uses the final implementation. The temporary instrumentation was
removed before the test gates. RSS is resident working set at the stage end;
peak is cumulative process peak, not memory allocated by that stage.

| Stage | Before s | After s | Before RSS MiB | After RSS MiB | Before peak MiB | After peak MiB |
|---|---:|---:|---:|---:|---:|---:|
| Sources | 0.002845 | 0.003449 | 66.47 | 66.30 | 78.32 | 78.31 |
| Port resolution (`types::check`) | 0.034692 | 0.037939 | 68.43 | 68.67 | 78.32 | 78.31 |
| Capsules, settings, sources and graphs | 0.245952 | 0.267494 | 184.41 | 181.83 | 184.41 | 181.83 |
| Schema digest | 0.000192 | 0.000195 | 184.41 | 181.84 | 184.41 | 181.84 |
| Finished image schema check | 30.632591 | 0.820949 | 184.58 | 185.68 | 184.62 | 185.68 |
| Canonical encoding | 0.190829 | 0.138520 | 210.75 | 199.21 | 250.60 | 199.21 |

Those profile processes took 31.861 and 2.054 s overall, with peaks of 250.60 and
226.29 MiB. The stage rows exclude loading/checking the world, the CLI's final
newline/output copy, file writing and teardown. The finished image schema check
dominated elapsed time; canonical subtree copies raised peak memory. Reusing
repeated schema work removes that time without skipping the finished-image check.

The saved native tool output is supplementary material under
`temp/emit395-task404-final/` (`results.json`, `results.md`, inputs, images and logs).
Stage profiles are under `temp/emit395-profile-404/`; the tables and hashes above
retain the results in tracked documentation. Reproduce scaling with a fresh output
directory and the same seed using the command in `tools/worldgen/README.md`.

<!-- trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039 -->
## Full-world check scaling

The component child index is built once per checked snapshot and shared by all
test/trace reachability walks. A proposed change-set world gets a fresh index after
its sound puts and deletes; the baseline keeps its own. This removes the repeated
whole-world scans behind the quadratic growth measured in ticket 423.

[Ticket 446's measurements](../../tools/worldgen/check-scaling-84132ae.md) retain
the phase profiles and release check timings, with the seed and binary hashes.
For native full-world profiles, set `CAPC_PROFILE=1` before running `capc check`.
It writes `capc-profile`, the phase and elapsed seconds as tab-separated stderr
records; sum repeated parse/schema records by phase. Timers exclude file reads,
schema loading/auditing, report assembly and teardown. Leave the variable unset
for ordinary timings. Wasm builds do not read the environment or use a clock.

## Incremental change-set checks, stage one

`Session::with_world(&options)` holds the world documents in `options.inputs`
beside the installed baseline. Run a complete accepted check once, then submit
independent change sets through `check` or `check_documents`. The session's world
and catalogues are immutable; making a new committed baseline needs a new session.
`check_full` and `check_full_documents` retain full trial traversal for equivalence
tests. With no extra documents they also bypass cached phase results for a full
baseline audit. Refused baselines and extra documents other than change sets use
full checking.

Shape checks cover the envelope and each put, as before. Resolve, types, logic and
text select the touched capsules and their dependency closure. Reader edges watch
capsule-valued strings in declarations and inherited type/catalogue defaults;
homes, wires, calls and writers keep structural components together. This is a
conservative invalidation index, not a second reference validator: literals that
look like capsule ids can add work, while name checks and suggestions still use
the complete world tables. Effective operations still come from `World::op`.

Replacements changing only revision and text reuse baseline resolve/types/logic
results. Revision conflicts and stored-trace revisions are checked separately;
the prose checks include touched capsules and readers of changed base-locale text
keys. Other edits recompute selected ports and secret provenance and merge them
with the baseline maps, preserving the complete view needed by later phases.
Only a baseline accepted by all phases can support selective trial checking.

The incremental shortcuts and their boundaries are:

| Shortcut | Sound condition and fallback |
| --- | --- |
| Baseline document/schema checks | Session documents and loaded schemas are immutable. Every extra document is parsed and shape-checked. A malformed envelope stops; a sound envelope with a malformed put still checks every sound put through the full per-capsule path. |
| Held world and baseline phase results | Only change-set inputs leave the baseline unchanged; cached entries must match its world revision. Extra declarations or another revision rebuild/recheck it. Immutable baseline diagnostics may be cached, but a refused baseline cannot enable selective trial checks. A no-input full audit bypasses phase caches. |
| Dependency index and selected capsules | The index belongs to that accepted baseline revision. Selection includes old readers, touched capsules, new structural references and supporting home/call/wire components. Any schema or preflight diagnostic disables selection. Any resolve, type, logic or text refusal found under selection discards that attempt and reruns all per-capsule phases with complete tables and ordinary phase cutoffs. |
| Revision-and-prose reuse of resolve/types/logic | Every put replaces an existing capsule, changes only revision/text, and passes revision, replaces, duplicate-touch, stored-trace and world-revision checks; there are no deletes or earlier diagnostics. Monotonic revision increments preserve existing pinned target availability. Otherwise run the per-capsule checks; refusals use the full traversal. |
| Baseline ports and secret provenance | Only unchanged capsules outside a sound dependency closure retain baseline entries. Selected capsules are recomputed and deleted entries removed. A refusal restarts with complete port/provenance reconstruction, without a baseline map. |
| Text reference/prose selection | The accepted baseline's ledger is updated privately for every sound put/delete; readers of changed base-locale keys join the selection. Schema/preflight refusals use full text traversal when phase cutoffs permit it; selected text refusals trigger the same full per-capsule retry. Global text diagnostics always remain enabled. |
| Snapshot declarations and component child index | Copy-on-write entries share only immutable declarations. Each trial owns replacements, deletions and text state, and rebuilds its child index. Trials never install changes into the held world. |
| Per-phase value and graph memoization | Value validation and component/flow summaries belong to one immutable phase invocation. A full retry creates new type/logic state; only the guarded baseline ports/provenance above survive across trials. |

The malformed-put filter and phase cutoffs are reference behaviour, not acceptance
shortcuts: malformed capsules are refused, sound entries continue, and phases after
the first semantic refusal remain unchecked. Family, catalogue, policy, acceptance
and confidentiality have their shortcuts in stage two, below.

Stage one still copies snapshot indexes, document/text bookkeeping and port maps;
it rebuilds the private trial's child index. Global catalogue value/type checks and
standalone traces remain in resolve/types because changed capsule targets can
alter their diagnostics. Text-key ledger maintenance scans the shared references.
Delete-reference checks scan every surviving capsule so their refusals are complete.
Stage two, below, covers family, catalogue, policy, acceptance and confidentiality.
A shared structural hub can make the affected closure large, so this is not a claim
that every edit is cheap.

`cargo test --offline -p capsule-compiler --test incremental` compares 221 generated
change sets each at 500 and 2,000 capsules, including accepted new puts and deletes,
phase refusals, malformed envelopes, shared text changes and inherited ops. It
compares complete reports, diagnostic order and the held baseline after a fresh
full audit. Every generated refusal kind is also paired with a prose-only put.
The shortcut-boundary test covers cache revision changes, refused baselines, extra
declarations, preflight refusals, shape refusals beside sound prose, stored/future
trace targets, and the review regression: revision-2 program/test/trace targets with
a prose-only replacement at revision 1 produce the same four ordered diagnostics.
[Release timings](../../tools/worldgen/incremental-e994c31.md) compare
the same generator's change-ten trial against held 2,000/10,000/50,000 worlds, with
three runs per mode. Run the adjacent `time-changes.py` using the validation Python
to reproduce them. It preserves each completed trial in tracked JSON; its Cargo
timing test is ignored during normal suites. The [pre-merge measurements](../../tools/worldgen/incremental-85b8afc.md)
and failed prototype remain available alongside the merged-checkout results.
Round two retains these historical timings: its fallbacks do not change the valid
change-ten path (accepted baseline, sound puts, valid revision increments, no
deletes or diagnostics). They are not measurements of refusing change sets.

## Incremental change-set checks, stage two

The world-wide phases (family, catalogue, policy, acceptance and confidentiality)
also check a change set incrementally (`src/incremental.rs`). When the session holds
an accepted baseline, it summarises that world as the trial of a change set that
changes nothing: the same world at the next revision, which is what every trial's
untouched part is. Every stored trace is older than a trial, so this differs from the
baseline's own check. The summary exists only if all five phases accept that null
trial. It splits each phase into units: a capsule's checks, a stored setting value,
a stored trace. While it builds them, the world records every capsule each unit looks
up, along with every ports or provenance entry and every label node it asks about.
A trial reruns only the units of changed capsules and the units that read one. The
rest give the summary's result, which is empty.

Changed capsules are stage one's dependency closure (touched capsules, their readers
and their structural components): the only capsules whose declarations, ports or
provenance can differ from the summarised world. A unit that raises anything sends
its whole phase to the full check, so every refusal, and the order of refusals, comes
from the full traversal, as in stage one.

| Shortcut | Sound condition and fallback |
| --- | --- |
| Null-trial summary | Built when the baseline is accepted and held (stage one's `ready`), at its world revision; another revision rebuilds it. If the null trial is refused by any world-wide phase, or any unit raises something, there is no summary and every trial runs the full phases. Only change sets reach it: extra declarations, cache revision changes and full audits keep the full path. |
| Prose only | Every put replaces an existing capsule, changing only revision and text (stage one's revision-and-prose reuse), with no deletes or earlier diagnostics. The world-wide phases never read a capsule's text or revision except in one place: an older trace's secret handle must not name a later revision than its secret's. A +1 increment can only satisfy that check. All five phases give the summary's empty result. Any other field changed: units. |
| Family | Reads only the capsule and its type, and change sets don't change types. Only touched capsules are checked. Anything raised: the full family and catalogue phase. |
| Catalogue | Only package membership reads capsules. The summary keeps which packages declare each capsule, and only touched members are checked, in those packages. Versions, the ledger, migrations and package declarations read no capsule and match the summary. Anything raised: the full phase. |
| Policy | Units: each capsule's values, menu (with every linked menu) and keymap; each stored value; each trace's access against its target's reach. Changed units and their readers rerun. The app-wide binding check reruns over every keymap now used, from the summary's per-capsule keymap use adjusted for the reruns. Type policies are unchanged. Anything raised: the full phase. |
| Labels | The confidentiality dataflow is kept as each capsule's own contribution (edges and marks over numbered nodes), with what each contribution read and each component's receivers. A trial rebuilds the contributions of changed capsules and of those that read one, then reruns reachability with the removed edges and marks taken out and the new ones added. If no contribution differs, the summary's labels stand. Label nodes whose value differs are reported, so checks that asked about them rerun even when they read no changed capsule (an event carries a label far from its emitter). |
| Acceptance | Units: each test, and each trace (with the labels above). Changed units, units that read a changed capsule, and units that asked about a changed label node rerun. Anything raised: the full phase. |
| Confidentiality | Units: each effect's secret reachability (its ports and provenance, and the secrets that arrive), and each trace's redaction rules. Rerun as for acceptance. Anything raised: the full phase. |

`Session::shortcuts` counts which path each trial took (`prose`, `units` or `full`,
then per phase its name or `<phase>.full`), for tests and profiling.

`world_wide_shortcuts_match_full_reports` in `tests/incremental.rs` aims at each
shortcut, at 500 and 2,000 capsules. Each case must give the full check's report
exactly and take the path named:

- Prose only, and prose beside a semantic edit.
- A family member edited with its binding kept, and a binding of the wrong kind.
- A package member owned by another package.
- Menu readers rechecked and accepted, and refused.
- A used keymap's global binding conflict.
- A stored value's capsule edited.
- A new program node outside, and then inside, a trace's access.
- Test and trace readers rechecked and accepted.
- A test without an expectation.
- Labels that change but stay redacted, and labels that change a trace must redact.
- Another world revision's summary, and the held world left untouched.

The generated-trials test also requires every path to be taken.
`rebuilt_labels_match_full_labels_and_report_nodes_changed_from_afar` (unit test)
checks the labels rebuild against full labels:

- A secret emitter hides a trigger's pc through its event. The trigger read nothing
  that changed, but its node is reported.
- Removing the mark un-hides it.
- A new capsule's nodes are numbered after the summary's.

[Stage-two timings](../../tools/worldgen/incremental-stage-two.md) and
[stage-one timings](../../tools/worldgen/incremental-stage-one.md) (ticket 475's
commit) were run on the same host with the same harness. Each times change-ten and a
semantic variant (each of its ten capsules also given `secret: false`, which the
world-wide phases read) against held 2,000/10,000/50,000 worlds, release, median of
three. At 50,000 capsules:

| | Full reference | Stage one | Stage two |
| --- | ---: | ---: | ---: |
| change-ten, whole check | 2.53-2.67 s | 0.888 s | 0.323 s |
| change-ten, world-wide phases | 0.55 s | 0.560 s | 0.000001 s |
| semantic, whole check | | 0.961 s | 0.427 s |
| semantic, world-wide phases | | 0.543 s | 0.002 s |

change-ten changes only prose, so it takes the prose shortcut; the semantic variant
reruns units. The summary is built during the warm-up check, which these timings
exclude. What still scales with world size: stage one's snapshot copies, the trial's
child index, the label reachability pass when a contribution changes, and the session
walking the baseline document list. Checks borrow immutable parsed documents;
they do not clone every baseline JSON value before constructing a private trial.

The timing script rejects a whole incremental check whose median is 0.5 s or more
at 50,000 capsules, as soon as those three runs finish. This includes every phase
and setup within the check, alongside the retained stage-one phase-ratio target.
Run `python -B tools/worldgen/test-time-changes.py -f` for the timing gate's boundary
tests. Saved results retain completed observations when a target fails.

The [round-two Windows recheck](../../tools/worldgen/incremental-stage-two-round-two.json)
stopped at a 0.548880 s median for change-ten at 50,000 capsules. After borrowing
the baseline documents, the [complete recheck](../../tools/worldgen/incremental-stage-two-borrowed.md)
measured 0.144447 s for change-ten and 0.256566 s for its semantic variant on
`windows-host`. Each is the median of three release runs; the original Linux
measurements above remain unchanged.

The [round-three merge recheck](../../tools/worldgen/incremental-stage-two-merged.md)
checks the round-two tree (`39c99a4`) with local `origin/main` (`00488c5`) merged in.
The compiler behavior is unchanged. All 27 release measurements matched the full
report; at 50,000 capsules the whole-check medians were 0.163224 s for change-ten
and 0.268657 s for its semantic variant.

## Saving and advancing a checked session

Ticket 579 adds a filesystem-free, host-owned checkpoint. Existing check methods
still run independent trials. The new API separates checking from advancing:

```rust,ignore
let mut session = Session::from_documents(&schemas, index, &world);
let checked = session.check_documents(&[], revision);
assert!(checked.accepted());
let binding = session.state_binding(revision);
let bytes = session.save_state(revision)?;

// expected comes from the host's trusted current revision/configuration record.
// On an Err, rebuild from authoritative documents and run the full check above.
let mut restored = Session::restore_state(&bytes, &expected)?;
let (report, accepted) = restored.check_change_set("request", change_json, revision);
if let Some(accepted) = accepted {
    let next_revision = restored.advance(accepted)?;
    let next_binding = restored.state_binding(next_revision);
    let next_bytes = restored.save_state(next_revision)?;
    // Commit world writes, next_revision, next_binding and next_bytes together.
}
```

`StateBinding` has public revision, schema, catalogue and compiler fingerprint
fields. Keep it in the host's checked-world record. Recompute it from trusted
installed inputs whenever schemas or catalogues change; do not derive the expected
binding from the archive being restored. A refusal identifies the differing world
revision, schema set, catalogues or compiler version and requires a full-check
fallback. The compiler fingerprint covers its source files, package version,
manifest and dependency lockfile, with source line endings normalized. Schema
binding covers loaded documents, file mappings and the schema index. Catalogue
binding covers named core, package, type, setting and ledger declarations; package
capsules and text remain world data. The host must associate revisions with the
correct world and change them with every world write.

The bytes contain the named documents, resolved world, dependency and component
indexes, typed ports and provenance, text references, and world-wide phase
summaries with their reader and confidentiality-label graphs. Accepted baseline
phase results are represented by empty diagnostic lists. Unchecked or refused
baselines cannot be saved. Independent refused trials and dry runs leave saved
baseline bytes unchanged. A saving accepted check returns an opaque token tied
to that session generation; another session or a later generation refuses it.
Advancing consumes the checked trial, installs its new revision and invalidates
older tokens. `world_documents()` exposes its materialized documents for a host's
full audit or fallback.

Restore checks the binding, format and checksum, reconstructs these results and
prepares schema patterns once. It performs no world validation. The checksum
detects damaged storage, not forgery: checkpoints are trusted cache data, never
user-supplied compiler inputs. Store them with the same protection as the checked
revision record. The schema and compiler compatibility checks do not authenticate
world contents.

Advance transfers reusable maps rather than copying them. It updates the named
documents and source locations, rebuilds the text index, and refreshes affected
summary units. Semantic changes also rebuild dependency and label graphs. These
index operations still scale with world size; advance does not rerun the full
checker. A summary that cannot establish acceptance for the next trial is dropped,
so that trial uses the ordinary full phase fallback. Serializing and restoring
the whole checkpoint also remain proportional to the saved state size. Store
adoption and incremental storage of the checkpoint are separate work.

`saved_restored_trials_and_accepted_chains_match_full_checks` compares complete
ordered reports for 221 generated trials at each of 500 and 2,000 capsules, then
advances, saves and restores twelve accepted semantic/prose edits per size. The
other checkpoint tests cover environment mismatches, corruption, dry runs,
refusals, stale tokens, inserts, text updates and deletion, with full audits after
advances. No Wasm ABI change is needed: a Rust module can use the same public
library API directly.

The [initial measurements](../../tools/worldgen/state-579.md) retain the version
that copied maps during advance. The [recheck](../../tools/worldgen/state-579-moved.md)
measures map transfer. Both retain raw observations, source hashes and memory
methods. Run `python -B tools/worldgen/time-state.py tools/worldgen/state-recheck.json`
with the validation Python, choosing an unused output name. It builds once and
runs three fresh release processes per size (2,000, 10,000 and 50,000), saves each
completed phase, and checks a median first-check budget below 0.5 seconds at
50,000. Native memory and time do not establish Fork fuel or linear-memory use.

## Remaining work

Making `capc` the store's checker (IMP-0008's last step). Ticket 2717 retired `validate.mjs`: capc checks its
examples (`capc corpus`), and its tests are cargo tests here.
