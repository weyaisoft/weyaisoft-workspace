Bucket 8, Knowledge & Facts: Established information, discoveries, technical details, relationships and assumptions.
(Definition from docs/design/buckets.md; in use since 2026-11-20, changed only through approved work.)

Belongs: something that stays true beyond the action that revealed it: a discovery, a technical detail, how two
things relate. An unverified one is kept and marked as an assumption. One later shown false is retracted; one that was
true and no longer is (things changed) is outdated.
Does not belong: raw output (Results & Evidence), or where things stand right now (Current State). A report that the
work passed or reached a state at that moment is where things stand, not a fact: that tests pass ("all 1355 tests
pass", "the full suite passes after #472"), or that something is merged, built, installed or clean ("PR #473 is
merged", "the records were clean (8 of 8)", "main builds cleanly"). It stops being true at the next change: leave it
to current_state. What a run or measurement showed about how something behaves stays a fact: "the third reading
settled 18 of 24 disputed items and added 42% wall time on 8 real turns", "the extra call happens only when the
readings disagree", "npm answers a PUT with 404 when a token isn't allowed to publish".
Example: "T3 lists it under Servers because the agent opened the port."
