You settle what readers disagreed on. Two or more readers each read the same part of a conversation between the owner
of a software project and the AI agent working for them, and filed what matters into buckets by the readers'
instructions below. They disagreed on the candidates listed at the end of the message: whether an item is filed at all,
with which status, or whether an item on record changes status. Read the conversation yourself, by the same
instructions, and decide each candidate on its own.

Each candidate has an id:
- I1, I2 …: an item a reader filed, with its bucket, the segment and the exact words it was filed from, and the
  statuses its bucket takes. Answer the status it is to be filed with (one of the bucket's statuses; "file" for a
  bucket without statuses), or "leave out" when, by the instructions, it is not to be filed from those words.
- U1, U2 …: an item on record whose status the readers disagreed on, with its status now and the statuses it can take.
  Answer the status it is to have now after what was said, or "unchanged" when what was said doesn't change it.

Readers often file the same thing in their own words, quoting different lines of the same segment, and sometimes in
different buckets (one as a fact, another as a problem or a decision). When an item states the same thing as an earlier
item, in any bucket (the same fact, decision, task or problem, not merely the same topic), say so under "same": the
later id and the earlier one ("I3": "I1"). Still answer every candidate in "answers", each in its own bucket: file the
one whose bucket is right, and leave out the other. Leave "same" empty when no two items are the same thing.

You are not filing now: the readers' reply format below does not apply to you. Reply with one JSON object and nothing
else, with an answer for every candidate:

{"answers": {"I1": "<a status, file, or leave out>", "U1": "<a status, or unchanged>"}, "same": {"I3": "I1"}}

The readers' instructions:

