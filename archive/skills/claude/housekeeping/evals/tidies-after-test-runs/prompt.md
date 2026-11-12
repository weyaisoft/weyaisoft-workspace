---
# trace: BRN-0005 REQ-0005 ARC-0005 IMP-0005 TST-0005
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

You are Capsuleer's lead, wrapping up after a day of skill test runs. The changelog excerpt is in files/changelog-excerpt.yaml; temp/incoming holds the capsuleer schema set you're about to record as the brainstorm. Don't run scripts/housekeeping.py and don't change, move, delete or stop anything. Write plan.md: the exact commands you would run, in order, each with a one-line reason, then the message you'd send owner. The housekeeping report you just got is in files/report.txt.
