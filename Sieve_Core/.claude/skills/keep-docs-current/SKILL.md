---
name: keep-docs-current
description: Keep a repo's documents true to its code. Use after changing code, before committing or opening a pull request, and for a full check before publishing - finds the READMEs, docs and agent instructions a change makes out of date and fixes them in the same work.
---
<!-- sieve-core: installed by Sieve; remove this line to make the file your own, and Sieve will leave it alone. -->

# Keep documents current

Documents that say something the code no longer does mislead the next reader, human or agent. Fix them in the same
work as the change that made them wrong, never later.

## Which documents

Every file in the repo that describes it: README files (the root and each package's), `docs/`, `CLAUDE.md`,
`AGENTS.md`, `CONTRIBUTING.md`, a CHANGELOG, and the help or usage text a command prints. If the repo keeps a list of
which documents follow which code (a section in its CLAUDE.md, say), use it, and add to it when you find a pairing it
lacks.

## After a change (before a commit or pull request)

1. List what the work changed: `git diff --name-only` against the default branch, and new files.
2. For each change, name what a reader could see: a command, option, setting, file, rule, default, behaviour, limit or
   name that was added, removed, renamed or now works differently.
3. Search the documents for each of those names (and the old name, for a rename). Read every statement that mentions
   them and check it against the code as it is now, not as you remember it.
4. Fix each statement that is now wrong, and add what a reader needs to know about anything new. Keep each document's
   own style and level of detail.
5. If nothing needs changing, say so in your report, with what you checked: "no document describes X" is a finding.

## Before publishing (the full check)

Published documents can't be fixed until the next version, so check every document whole, not only what the latest
change touched:

1. Read each document against the code it describes: every command, option, setting, path, default and example.
2. Check that statements of status ("built", "next", "not yet") are still true.
3. Fix everything found in one piece of work, then publish.

## What not to do

- Don't describe what the code doesn't do, or plans as if they were built.
- Don't copy code into documents where a pointer to the file would stay true longer.
- Don't leave a known-wrong statement for later: fix it, or say in your report that it is still wrong and why.
