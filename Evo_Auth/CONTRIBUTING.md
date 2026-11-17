<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0062 REQ-0054 ARC-0038 REQ-0082 REQ-0084 REQ-0087 REQ-0089 ARC-0015 REQ-0005 IMP-0048 TST-0032 TST-0056 -->
# Contributing

Thank you for helping. This page covers how to build the project, the checks a change has to pass and the rules the code follows.

Report a vulnerability through the route in `SECURITY.md`, not as an issue.

## Setup

You need Node and pnpm at the versions in the root `package.json` (`packageManager`) and the `engines` field of the packages. Then, from the repository root:

```
pnpm install
pnpm build
```

A fresh `pnpm install` prints warnings that the `evo-auth` command cannot be linked. The command's file does not exist until the first build; run `pnpm build`, then `pnpm install` again, and the warnings go away.

## Checks

Run what your change touches, and these before you send it:

```
pnpm lint            # oxlint
pnpm test:core test/tokens --bail 1   # the tests of what you changed: pick the package script and a folder
pnpm check:lint      # the import boundaries between packages
pnpm check:docs      # the generated reference pages match the code
pnpm check:snippets  # the mount snippets in README.md and docs/ type-check
pnpm check:schema    # the component's tables stay compatible with the last release
pnpm check:public    # public files, licence headers, no machine paths, no keys in client bundles
pnpm run check:packed
```

`pnpm check:public` reads the built output, so run `pnpm build` and both examples' builds (`pnpm --filter evo-auth-example-tanstack-convex build` and `pnpm --filter evo-auth-example-tanstack-server build`) first.

## Rules the code follows

- Every source file starts with `// SPDX-License-Identifier: MIT` (after a shebang line, where there is one). Files a tool writes, such as `_generated` folders and `routeTree.gen.ts`, are left alone.
- `@evo-auth/core` has no runtime dependency and uses only Web-standard globals. No `node:` imports, and no `process`, `Buffer` or `require`, in `packages/core/src` outside `src/cli`.
- Relative imports end in `.js` and are written in their shortest form. No import leaves its package.
- No source, default or example contains a machine path (a drive-letter path or a home-directory path) or the name of another project.
- Secrets never appear in code, fixtures, logs or error messages. Tests generate their own keys.
- Unknown or malformed input is refused with one message that says why, by name and never by value.
- A change to the component's tables is either backward compatible or comes with a migration and upgrade notes; see `docs/upgrading.md`. List user-visible changes in `CHANGELOG.md` under Unreleased.

## Working on Windows

Creating a symbolic link on Windows needs administrator rights or Developer Mode. Without them the self-tests of the snippet check's cleanup run on a junction and a hard link only; its removal over symbolic links is exercised on Linux or macOS. If you change that cleanup code, run `pnpm check:snippets` on one of those systems as well.
