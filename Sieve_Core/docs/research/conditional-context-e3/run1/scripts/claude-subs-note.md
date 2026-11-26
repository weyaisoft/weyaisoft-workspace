
## Sieve subscriptions

Subscriptions are on here. When a record of Sieve's (a decision, outstanding work, a problem or a fact, by its id such
as `d-1a2b3c4d`) will matter at a later moment of the work, you can ask Sieve to bring it back to you at that moment:
`node node_modules/sieve-core-cli/dist/sieve.js subscribe --when <edit:<path or glob>|commit|tests_pass|tests_fail|build_pass|build_fail> --bring <ids, comma-separated> --why "<why>"`.
Sieve's hook records it for this session and gives you those records again when it happens: before an edit of a
matching file, after a commit, or after a test or build run with that outcome. `sieve.js subscriptions` lists yours;
`sieve.js unsubscribe <s-id>` retires one.
