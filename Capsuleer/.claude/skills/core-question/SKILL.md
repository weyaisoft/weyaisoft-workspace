---
name: core-question
description: Use when your reply is about to ask the owner something - a shall-I, should I, do you want, which option, or a request that he run, check, set up or decide something. Says what to do before asking (take the obvious default, do the step yourself, look it up in code, records, config and live state) and how to ask what is left (once, inline, plain text), with real incidents of each mistake. Not for reading a spec back before building (prd-spec).
---

Parent: core, the owner's always-on rules (his global rules, not a kit skill). Shared: also draws on research and prd-spec.

# Before asking the owner

The owner has corrected agents for asking more than for almost anything else. Nearly every question was one the agent
could answer itself.

1. **Is there an obvious default?** Take it, say it in one line, carry on.
2. **Can you do it yourself?** Setup, config, a restart, a push, a merge, a VM test: do it.
3. **Could you find out?** Read the code, records, `.env` and the app's own logs; probe the device. Ask only what is
   left, and say what you found.
4. **Still need him?** One plain question, inline, with your suggested default. Never a popup, question box or
   side-task chip.
5. **Keep the project's goal in view.** A question that offers to give up the point of the project is not a question.

## Correct and incorrect

**Take the obvious default** (10 bad)
- Incorrect: asked the owner to pick an OpenID provider he knew nothing about instead of proposing Google; offered a menu whose option A was the ticket just finished; kept asking whether to
  push and asked the owner to merge when it could merge itself; saw the ssh alias still
  pointed at a dead address and left it for him to raise.
- Correct: fix the alias, say so in one line, carry on.

**Do it yourself** (11 bad)
- Incorrect: wrote a brief for the owner to run in another app instead of connecting the tool here;
  asked him to swap a CV upload by hand; asked him to run checks it could run in a VM;
  asked him to add an SSH key when a token was already in master.env.
- Correct: the step the tools allow is yours.

**Look first** (10 bad)
- Incorrect: asked for an API key already in the env file; asked which model was in use when the app
  records it; asked about LED hardware without probing it; asked the owner to turn on
  something that was already on; planned a CUDA build on a PC with no NVIDIA card.
- Correct: probe, read, then ask only what the system cannot tell you.

**Ask once, inline** (6 bad)
- Incorrect: popup questions after being told not to; checked three wrong places for "the
  CLAUDE.md folder" instead of asking for the path after the first miss.
- Correct: after one miss on an ambiguous place, one plain question for the exact path.

**Keep the goal central** (2 bad)
- Incorrect: asked the owner to accept 30 fps on a project whose point was recovering frame rate.
- Correct: test each option against the stated purpose before offering it.
