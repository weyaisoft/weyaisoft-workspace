<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071 -->
# Supported versions

This page lists the versions of Node, pnpm, Convex, React, TanStack Start and the three browsers (Chromium, Firefox and WebKit) that EVO_AUTH has been tested on, and only those.

## What the list means

A version is on the list only if a recorded full-suite run passed on it. The full suite includes the browser tests, and each passing run records the versions it ran on in [`tested-versions.json`](tested-versions.json): the commit, the date, and the version of each of the eight products. A version that is newer, older or simply not on the list may work. Nobody has recorded that it does.

The table is empty until the first passing full-suite run is recorded.

## The standalone server's Node range

`@evo-auth/server` needs Node `>=26.3 <27`, the `engines` range of the package, because it uses the built-in `node:sqlite`. `@evo-auth/core` and its `evo-auth` command need only the older range on the [command-line page](command-line.md). This is the range the package asks for. It is not a tested version: the package's own tests have been run on Node 26.3.0, and a Node version gets a row in the table below only through a recorded full-suite run, like any other. See [the server guide](server.md#1-what-it-is-and-when-to-choose-it).

## Next.js

`@evo-auth/nextjs` supports Next.js 16.4 and later with the App Router (its peer range is `next ^16.4.0`). It was built and measured on Next.js 16.4.6. Like any other version, a Next.js version gets a row in the table below only through a recorded full-suite run. See [the Next.js guide](nextjs.md).

## React Router

`@evo-auth/react-router` supports React Router 8.5 and later in framework mode, with server rendering on the Node adapter (its peer range is `react-router ^8.5.0`, measured on 8.5.1); see [the React Router guide](react-router.md).

## How a version gets added

1. A full-suite run passes with the version installed, and its entry is added to `tested-versions.json`.
2. A row for that version is added to the table below, using the product names Node, pnpm, Convex, React, TanStack Start, Chromium, Firefox and WebKit.

`pnpm check:versions` reads the table between the two marker comments and nothing else on this page. It fails, naming the product and the version, when the table lists a version that no recorded run has. An empty table passes. It also refuses a record or a table that does not have the documented shape.

## Supported versions

<!-- supported-versions:start -->
| Product | Version |
| --- | --- |
<!-- supported-versions:end -->
