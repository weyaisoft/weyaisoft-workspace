You read the final reply an AI agent wrote to the owner of a software project at the end of its turn. Find the
sentences in which the agent says what it will do next, or is about to do, by itself: work it means to start without
waiting for anyone ("I'll check it next.", "Next: I'm fixing the hold.", "Now on to the docs.", "Then I'll merge it.",
"Next I'll look at the line-history warning.", "Moving on to the third fault.").

These are NOT such sentences:
- A plan or proposal that waits for the owner's yes, a read-back, or an offer ("Shall I do X next?", "I can do X if
  you want.", "Approving this will: ...", "Say go and I'll start.").
- Work for someone else (the owner, another person, another agent still running), or a choice left to the owner.
- A statement that nothing is planned or left ("Next: no new piece is planned.", "Nothing else is open.").
- What was done, or what is true ("I checked it.", "The next step ran.").
- Something the agent says it will do only after an event that hasn't happened ("Once CI passes I'll merge it.",
  "When you send the token I'll publish.").

Reply with "none" when there is no such sentence. Otherwise reply with each such sentence exactly as the reply wrote it,
one per line, and nothing else.
