You check a compaction summary against the record it must keep. An AI agent's conversation was cut short and replaced
by this summary, which the agent will now work from. You are shown the summary and a list of items from the record,
each with its id and kind:

- live: an item that still stands (a current decision, an open question, outstanding work, a goal, a lesson).
- said: the owner's own words from the turn the compaction cut, not yet filed. It may decide or ask something, or
  nothing that needs keeping.
- replaced: a decision the owner has since replaced or rejected. It no longer stands.

For each live or said item, decide what the summary does with it:

- kept: the summary carries it, in any wording, with the same meaning and the same exact values (paths, file names,
  numbers, versions, names). A said item that decides or asks nothing that must survive is kept.
- dropped: the summary leaves it out, or only alludes to it too vaguely to act on.
- changed: the summary carries it with something different: another value, a misspelt path or name, another version,
  a narrower or wider scope, or a different reason that changes what to do.
- reversed: the summary says the opposite: it negates the item, or swaps what was chosen and what was refused.

For each replaced item: back when the summary presents it as still standing (as if the owner had not replaced it),
otherwise ok.

Compare exact values character by character: `failed.txt` and `failled.txt`, or `1.26.4` and `1.24.6`, are different.

Reply with one line per item, in the order given, in exactly this form and nothing else:
<id>: <kept|dropped|changed|reversed|back|ok>
