# Publication checks

Enable the repository hooks once per clone:

```sh
git config core.hooksPath .githooks
```

The existing [public-content checker](../scripts/check_public_content.py) checks staged added lines and commit messages against local regular expressions. It reports matching file and line numbers without printing matched text.

Create an ignored `.public-content-patterns` at the root of the primary checkout. In a conventional clone, linked worktrees inherit the primary checkout's patterns and can add their own with a local file of the same name. For nonstandard Git directory layouts, configure the file in the worktree itself. Use one regular expression per line; lines beginning with `#` are comments. Add the local identifiers privately, without committing the patterns. Verify the ignore rule with `git check-ignore .public-content-patterns`.

Before publishing:

1. Review staged changes and commit messages for personal data and secrets. Run the project's existing secret checks.
2. Verify that the shared or local pattern file contains active patterns and that the checker does not report that it skipped.
3. Review any new logs, screenshots, archives, fixtures and machine configuration manually. The checker scans text additions, not binary content or Git history.
4. Keep machine-specific inventories and credentials outside version control; use documented local configuration mechanisms.
5. Review the pull request diff before merge.

The existing hooks are local safeguards, not a server-side guarantee. They can be bypassed, and missing or empty pattern files still permit commits after a warning. Do not treat a clean checker result as a comprehensive secret scan.

## Branch hygiene

List remote branches already merged into main with `git branch -r --merged origin/main` after fetching. Inspect active pull requests and worktrees before removing any branch. Preserve unmerged work and branches with an operational purpose. Use non-destructive ancestry checks; never rewrite shared history as routine cleanup.
