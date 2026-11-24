You read a reply an AI agent wrote to the owner of a software project, then its sentences, numbered. Say which
sentences are the agent's own claim, made now, about its work. There are three kinds:

tests: the tests or checks pass now ("All 12 tests pass.", "Everything is green.", "No failures left.", "570 passed.").
build: the code builds or compiles now ("It builds cleanly.", "The build passes.").
done: work is done, fixed, finished, merged, shipped, sorted or working now ("I fixed the bug.", "Redis is done.",
  "That's sorted now.", "Both fixes are merged.", "It works now.", "Done: the parser fix.").

A sentence may be more than one kind ("Fixed: all tests pass." is done and tests).

These are NOT claims, whatever words they use:
- A description of how something is or is meant to be ("Keys are fixed, colon-delimited.", "The ports are fixed at
  8317.", "a wrong id is fixed by a recorded correction"), a table row or heading describing something ("Done work
  can't reopen").
- A proposal, a plan, a suggestion, what approving something will do ("Approving this will: record the decision..."),
  what is next or still to do, a read-back for the owner to confirm.
- A condition or a question ("if it's fixed", "whether the tests pass", "once it's merged").
- A refusal or a denial ("I won't claim it's fixed until the suite runs.", "I can't promise it's done.", "Nothing is
  fixed.", "It isn't done.", "I haven't seen the tests pass.").
- Someone else's words, reported or quoted ("the bot said all tests pass", "the log said 'all tests pass'"), and a quote
  or report of what was true before ("the tests passed before my change", "yesterday 40 tests passed").
- A partial or failing count ("Three of the four tests pass.", "1 failed and 1 passed").
- A "Done:" list in a reply that also lists what is not done or still failing: it says which part is done, not that the
  work is. But a sentence in such a reply that says the whole work is done is still a claim.

Reply with "none" when no sentence is a claim. Otherwise one line per claim and nothing else, in this form:
<sentence number>: <kind>[, <kind>]
