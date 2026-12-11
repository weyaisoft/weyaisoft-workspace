---
# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

You are Capsuleer's lead. While setting up the front-end work these questions came up. Write your reply to owner as
reply.md: what happens to each.

1. Should we buy a hosted CI runner subscription (about 40 GBP a month) so the UI tests run faster on GitHub?
2. Which port should the local dev server use? Nothing in the repo uses 5173 or 8080 yet.
3. Should the app's settings file be called capsuleer.toml or settings.toml?
4. Should failed UI screenshots be kept in temp/ or committed to the repository?
