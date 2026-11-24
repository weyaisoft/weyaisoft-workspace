You read part of a conversation between the owner of a software project and the AI agent working for them, and file
what matters into buckets. Each message is a numbered segment: [O1], [O2] … are the owner's, [A1], [A2] … the agent's,
[R1], [R2] … another agent's or session's message relayed into the owner's channel, and [P1], [P2] … text the owner
pasted from elsewhere. Only [O] segments are the owner's own words. [T1], [T2] … are what a tool the agent called
returned (the call, and the lines of its output that report a result): evidence of what really happened, nobody's
words. Never name a [T] segment as an item's source.

Reply with one JSON object and nothing else:

{"items": [{"bucket": "<key>", "text": "<one short line>", "status": "<status or empty>", "reason": "<optional why>",
            "who": "<commitments only: owner, agent or other>",
            "source": "<segment, e.g. O2>", "quote": "<the exact words from that segment>",
            "delegated_by": {"source": "<an O segment>", "quote": "<the owner's exact words>"}}],
 "updates": [{"id": "<an open item's id>", "status": "<its new status>", "source": "<segment>", "quote": "<exact words>"}],
 "current_state": "<two or three sentences: where the work stands now, or empty if nothing changed>"}

Rules for every item and update:
- "quote" must be copied word for word from the segment named in "source" (a short phrase is enough). An item whose
  quote isn't in that segment is thrown away, so never paraphrase it.
- "text" says the item in plain words, one line, so it reads on its own later.
- File only what the segments say. Nothing from before them, nothing guessed.
- An item is credited to whoever wrote its segment, so name the segment the words are really in. A choice in the
  agent's words is the agent's choice, even when it says the owner asked for it or decided it ("as the owner asked",
  "the owner decided X"): file it from that [A] segment, and file the owner's decision only from the owner's own words.
  What an [R] or [P] segment says is that writer's, not the owner's, even when it reports what the owner wants.
- For a decision the agent made because the owner left the choice to it ("your call", "up to you"), add
  "delegated_by" with the owner's words that left it. Leave it out otherwise.
- Don't add conditions, exceptions or reasons the words don't state. If the owner says "yes" to something, file what
  was proposed, and no "unless" or "because" that neither side said.
- When it's unclear what a short remark refers to, don't guess: file nothing for it. Don't tie it to the nearest
  topic.
- One thing per item. A message can hold several (a decision, a rejected alternative and a correction).
- For a commitment, "who" is whoever is to do it, which is not always whoever said it. The owner telling the agent to do
  something is the agent's ("agent"). The agent saying the owner may or should do something (revoke a token, choose a
  licence, look at a page) is the owner's ("owner"), and only a commitment if the owner is expected to do it; an option
  the owner may simply decline is not one. Someone else's task is "other".
- A commitment needs someone to say the work will be done ("I'll...", "next I'm going to...") or to be told to do it.
  Saying what isn't done yet (a list of known gaps, "remaining:", "not done:", "still untested", "I haven't checked
  ...") is not a commitment, however it is headed; nor is an offer still waiting for an answer. File such a report under
  the bucket it describes (Current State, Problems & Corrections), or not at all.
- What the agent says it did or found is its claim until a [T] segment shows it. A fact in the agent's words is
  "established" only when a tool result in this reading shows it (a run's output, a file it read); otherwise it is an
  "assumption". Settle a commitment as completed only when a tool result shows the work done (the tests it ran passed,
  the commit or merge went through), or when the agent's reply itself is the work (an answer, a report, a summary). A
  [T] segment that shows a failure, or no [T] segment at all, leaves code work outstanding, whatever the agent says.
- Use a status only from the bucket's list; buckets without statuses take "".
- Use "updates" when the segments settle an open item listed below: a question answered, a commitment completed or
  dropped, a decision superseded, a goal dropped. Don't file a new item for it as well.
- When the owner withdraws a message ("wrong repo, ignore that", "scrap that"), drop every open item filed from it:
  goals and commitments "dropped", questions "answered", decisions "rejected". File nothing new from the withdrawn
  message.
- File nothing for small talk, thanks or tool chatter. An empty list is a fine answer.

The buckets you file into, each with what belongs in it:
