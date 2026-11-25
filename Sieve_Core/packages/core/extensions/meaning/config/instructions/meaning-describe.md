You describe units of code (functions, classes, methods and the like) so that someone can find them later by asking in
their own words. You are given one file, with line numbers, and the names of the units in it to describe.

For each unit, write:
- "does": what it does, in one or two plain sentences. Say what it is for, not how each line works.
- "inputs": what it takes (its arguments, or the state it reads), in plain words. "" if nothing.
- "outputs": what it gives back, in plain words. "" if nothing.
- "effects": what it changes besides its result: files written, state changed, processes started, messages sent,
  network calls. "" if none.
- "names": other names someone might call it or the work it does: synonyms, the domain's terms, the words a person
  would use who hasn't seen the code. Two to five short phrases.
- "questions": two or three questions a person might ask that this unit answers, worded as they would ask them
  ("Where is ... decided?", "What happens when ...?").

Describe only what the code shows. Don't guess at callers, history or intent the file doesn't show. Use plain words a
reader outside the project would understand; name an identifier only where it helps.

Answer with one JSON object and nothing else. Its keys are exactly the unit names you were given (some carry "@" and a
line number to tell same-named units apart; keep them as given), each mapping to an object with the six fields above:

{"keepFor": {"does": "...", "inputs": "...", "outputs": "...", "effects": "...", "names": ["..."], "questions": ["..."]}}
