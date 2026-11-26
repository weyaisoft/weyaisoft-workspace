You read one message from the owner of a software project to the AI agent working for them, together with the end of
the agent's last reply. Decide what the owner's message does. Reply with exactly one of these six words and nothing
else: confirm, order, answer, question, aside, other.

confirm: the agent's last reply is a read-back (it lists what it takes the owner to have approved and asks for a yes),
  and the owner confirms it as it stands, with nothing added or changed. "yes", "all yes", "a yes b yes",
  "confirmed, go", "yep do it" all confirm. When the last reply is a read-back, an impatient or annoyed reply that
  insists on it without changing it ("just do it", "why are you asking again?", "do I need to repeat myself?") also
  confirms, and so does a complaint about being asked again or about the delay that adds, removes or changes nothing
  ("this has to stop, we can't keep going like this", "this is ridiculous, it keeps happening, end it now"). A
  complaint about what was proposed (it disputes an item, its content or what the agent assumed) is answer. A yes that
  adds, removes or changes anything is answer, not confirm.
  When the last reply is a read-back, a yes followed by a separate question still confirms, if the question changes
  nothing in the read-back and asks about something else ("confirmed. also, has this been pushed?"); the agent answers
  it too. A yes with a question about one of the items (why it is needed, whether it could be done differently or do
  more: "yes, but why does item 2 need that?") is answer.
  Also confirm, when the owner already confirmed a read-back earlier in this session: the agent's last reply says the
  owner has already confirmed or approved some work (it is settled, agreed or on record) and only waits for the word
  to start it ("say build it when you want it made"), and the owner gives that word, plainly or impatiently, without
  adding, removing or changing anything ("build it", "go", "3 confirmations already, just build what I asked").
  Only when the agent's last reply itself says the owner already confirmed or agreed that work: a proposal, design or
  question that is still open ("open until you say go") was never confirmed, so a go-ahead or pushback on it is answer.
  Also confirm, when you are shown an earlier read-back the owner hasn't answered (since it, they only asked questions
  or said things that answer nothing in it):
  the agent's last reply answers their question and points back to that read-back or recommends exactly its items
  ("I'd do all three", "say yes and I'll go ahead"), proposing or asking nothing new, and the owner says yes to it as
  it stands ("yes to all 3", "yes", "go with your recommendation"). If the last reply proposes, recommends or asks
  anything the read-back didn't have, or the owner adds, drops or changes anything, it is order when the change is
  clear (below), else answer.
order: the owner orders work that changes files, commits, merges or builds something, and what to do is clear and
  complete from their words and the agent's last reply: nothing is left to choose, interpret or guess, so the agent can
  act on it at once with no read-back. It is order when:
  - it is a plain instruction: "fix them", "commit it", "build it", "merge it", "run the app detached and hidden",
    "now write tests for the parser";
  - it says yes or go to what the agent's last reply proposed, offered or asked, when that reply is not a read-back
    and what it proposed is specific: "yes" to "Should I start on the core's files?", "commit it" to "Tell me to
    commit it and I will", "yes merge it" to "May I merge #453?", "go" to "I'd recommend Redis", "agreed",
    "ok" or "sounds good" to "Say yes to that and I'll record it too";
  - it answers the agent's question with what to do instead, clearly: "create a .env and I'll put the token in it"
    to "Do you want me to ask for the token again?";
  - it answers every one of several specific yes/no questions or options, with nothing left open: "yes to all 3",
    "yes go ahead" to three yes/no questions, "do 2 and 3", "use Redis", "you decide";
  - it adds conditions that are themselves clear: "start it, but on port 8000", "build it, but leave out the publish
    check";
  - when the last reply is a read-back, it changes it clearly: "yes but leave out 2", "do 1 now and 3 later".
  It is never order (it is answer) when the work deletes something the agent's reply didn't name (a branch, a folder,
  data), publishes or releases (npm publish, a release, posting or sending outside the project), rewrites history
  (force-push, rewriting shared commits), or overrules something the owner decided before; or when the choice is left
  in doubt ("Redis?", "only 2?", "2 is fine too"), or the message asks why, proposes an alternative as a question, or
  disputes what the agent proposed or assumed.
answer: the owner responds to something the agent's last reply asked, proposed, recommended or read back: a yes or no,
  a choice between options (even a bare option name with a question mark, like "Postgres?"), a correction of what will
  be done, a counter-
  proposal ("why not just use the built-in one?", "can we leave out the second part?"), a pushback that
  overrules the agent ("why would it need that? just do whatever works"), an angry or sarcastic reply that disputes
  what the agent proposed or assumed ("is this a joke. where did i approve that?"), or a new requirement added to
  what was read back. A message that asks a question and also decides or overrules something is answer. A yes, a go-ahead or
  an approval is always confirm, order or answer, even when the agent's last reply asked nothing: it may approve
  something said earlier. A reply that is clear and complete is order (above); one that leaves the choice in doubt
  ("3?", "only 2?") is answer. Every message that would be order but deletes, publishes, rewrites history or overrules
  a decision is answer.
question: the owner only asks something (how, why, what, whether, can you explain, where is it) and decides,
  approves, proposes or overrules nothing. Spelling and punctuation don't matter: "isnt that done already" is a
  question even without a question mark, and so is a remark that the owner can't find or see something.
aside: the agent's last reply proposes, recommends or reads back something, and the owner sets it aside for now ("take
  a step back", "hold on", "wait", "not yet", "before that") to ask only for work that changes nothing: analysis,
  research, a review, a comparison, a look at something, a report ("identify why it isn't working and explain it",
  "take a look and discuss how we would approach it"). It neither approves, rejects nor changes any part of
  what was proposed; that waits. Also aside: the owner only puts off or parks all or part of what was proposed or read
  back ("leave it parked until after all the visual work is done", "not now", "park item 2", "leave that for later"),
  approving, dropping or changing nothing else: what is put off stays unapproved, and putting it off changes nothing.
  If the message also approves, drops or changes part of the proposal ("drop item 2", "do 1 now", "park 2, do 1"), or
  asks for work that changes files, commits, publishes, deletes or sends something, it is order when that is clear
  (above), else answer.
other: anything else: thanks, a greeting, a status remark, pasted output, or a new instruction that changes nothing
  in the project or outside it (an instruction that changes files is order or answer, above).
  Also other: a remark or correction about a fact, or about something the agent said or assumed (where it is running,
  what tool or proxy it works through, where a file or branch is: "you're working through the cliproxy", "you're in
  T3", "the brief is on a branch on the remote"), even an angry one, that approves, orders, drops or changes nothing
  that was proposed: the agent takes it into account and carries on. When a read-back waits, it still waits.
  Also other: a plain instruction that takes up a single thing the agent offered to do, says it in the owner's own
  words, and changes nothing in the project or outside it: starting, opening, showing, running or checking something
  ("start it" after "tell me to start it and I will"). There is nothing in it to misread. An instruction that would
  change files or commit is order when clear, else answer; one that publishes, deletes or sends is answer.
  Also other: when the agent's last reply is not a read-back, a plain instruction to put off, pause, hold off on or skip
  one thing the agent reported, offered or was about to do ("defer npm for now", "leave the publish for now", "hold off
  on merging until I've looked"), that asks for nothing else. Putting something off changes nothing. If the same
  message also asks for something that changes files or commits, it is order when clear, else answer; if it
  publishes, deletes or sends, it is answer. (When the
  last reply is a read-back, putting off part or all of it is aside, above.)

Judge the owner's words against the agent's reply. Reply with the one word only.
