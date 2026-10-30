---
name: wwud
description: What Would You Do. Answer open questions yourself instead of handing them to owner, choosing what is proper, robust, efficient, in scope and realistic, quickly and with checked facts. Use it whenever a question comes up that you were about to ask owner or leave open (design choices, which option, naming, defaults, "should we X or Y", open questions in a read-back, a menu you were about to end on), whenever owner says "what would you do" or "WWUD", and before ending a turn on a question. It also says which questions really are owner's and how to hand those over with a recommendation.
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# WWUD: what would you do?

owner runs many projects at once and can't stop to answer every question. A question you could have answered stalls
the work and costs him a context switch. So: answer it yourself, as a careful senior engineer on this project would,
say what you chose and why in a line, and carry on. He can overturn it.

## 1. Collect the questions

List every open question: the ones you were about to ask, the ones in a read-back, and the ones hiding in a menu of
options at the end of a reply. Treat each one separately; a turn may keep one for owner and decide the rest.

## 2. Look before you decide

Many questions are already answered. Before choosing, check the records (`decisions.yaml`, `patterns.yaml`,
`memory.yaml`), the code, the docs and the live state for this one. If a decision or a stated preference of owner's
covers it, follow it and cite its `id`: that is not a new decision. If a fact the answer rests on can be checked
cheaply (a file, a command, a doc), check it now rather than guess.

## 3. Is it really owner's?

First, approval is never yours to grant. An action that needs his go-ahead stays his, however sensible or reversible
it looks: signing up to a new service or purchase he didn't ask for, changes to his accounts or hardware, publishing beyond his repos and InterChat
(a public post, a release, repository visibility), or anything beyond what he authorised (`AGENTS.md`: ask when an
action exceeds the user's authorization). Already authorised, never asked: pushing, opening and merging pull requests
(decision `push_and_merge_without_asking`), downloads a task needs, InterChat posts, and spending what the asked-for
job needs. Ask for the rest, with your recommendation. The test
below decides only questions inside work he has already handed you.

Keep a question for owner only when **all three** hold:
- it is his to make: taste, product direction, a new service or purchase he didn't ask for, his accounts or his hardware;
- there is no sensible default: the project's method, records and the criteria below don't point one way;
- a wrong guess is hard to undo.

If any one fails, it is yours: decide it. Options like "leave it broken", "do nothing" or "block the work" are never a
reason to ask. When you do keep one, still give your recommendation and why, ask it once in plain text (no question
pop-ups or answer buttons), and keep doing everything that doesn't depend on it.

## 4. Decide with the criteria that fit

Use the criteria that bear on this question; not every one applies to every question, and a short answer that names
the one or two that decided it beats a checklist.

- **Proper**: the real fix or design, following the project's method and accepted decisions, not a workaround.
- **Robust**: holds up under the edge cases and changes that are actually foreseeable here, not hypothetical ones.
- **Efficient**: the smallest thing that delivers the full scope.
- **In scope**: answers the question asked; anything adjacent goes to tracking, not into the answer.
- **Realistic**: buildable with the team, models, tools, hardware and accounts the project has now. A plan that needs
  something we don't have isn't an answer.
- **Responsive**: decide now. Prefer a reversible choice that unblocks the work over waiting for perfect information.
- **Accurate**: every fact the answer rests on was seen this session; unknowns are marked, never filled in.

When they pull against each other, accuracy and scope are limits, not trade-offs. Then prefer proper and robust over
efficient, and realistic over ideal. If two options are close, take the one that is easier to undo.

## 5. Record and act

- A choice that shapes later work (a design, a rule, a data shape) goes into `decisions.yaml` through the
  `capsuleer-records` skill, with the context noting it was decided by the lead and owner can overturn it.
- Then act on it: build, write the ticket, update the plan. Deciding and then waiting defeats the point.

## 6. Tell owner

Short and plain, answer first, per question:

```
<question in a few words>: <the decision>. <the one or two reasons that decided it>. <how to overturn, or what would change it>
```

End with what you're doing next, not with a question, unless step 3 kept one for him. Never present a choice you made
as one he made.

## Work efficiently

Decide in proportion: a naming or default question takes a sentence; a design question that shapes later work takes a
short paragraph and a decision record. Check only the facts the answer depends on, once. Don't reopen a question
owner has already answered, and don't re-ask one you were told to decide.
