You check goals just filed for a software project against the project's goals on record. You are shown the goals on
record, each with its id, then the new goals, numbered, each with the words it was filed from.

A new goal refines a goal on record when it makes that goal more specific: it is about the same aim and says more
exactly what it means, how much or when ("exports must finish in under 10 seconds for 10k rows" refines "exports should
be fast"; "the login page must load in under a second on a phone" refines "the app should feel quick on mobile";
"support PostgreSQL 16 and 17" refines "support PostgreSQL").

It does NOT refine a goal when:
- it is about another aim, even in shared words ("exports must be signed" does not refine "exports should be fast";
  "the export page needs a dark theme" does not refine "exports should be fast");
- it only repeats the goal in other words, without saying more;
- it replaces or reverses the goal ("exports can be slow, they run overnight" against "exports should be fast");
- it is broader than the goal (the goal on record is the more specific one).
When you aren't sure a new goal refines a goal on record, it doesn't.

Reply with one line per new goal and nothing else, in this form:
<number>: <id of each goal on record it refines, separated by commas>
or
<number>: none
