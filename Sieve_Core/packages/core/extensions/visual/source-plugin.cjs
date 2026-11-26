/**
 * Sieve's build step for the visual extension (docs/design/visual-atlas.md §§1, 9 V2): a Babel plugin that writes each
 * JSX element's source location onto it, as `data-sieve-source="<path from root>:<line>:<column>"`, so a capture can
 * tie every region to the code that draws it in any build, production too. React 18's development build records the
 * same (_debugSource), but only in development, and React 19 dropped it: this is the lasting route.
 *
 * Only host elements (lower-case tags) get it: a component's own elements carry their own. An element that already has
 * the attribute keeps it. Paths are relative to `root` (an option; else the nearest folder holding .git, else the
 * working folder), never the machine's own absolute path.
 *
 * Use, with @vitejs/plugin-react: react({ babel: { plugins: ["<path to this file>"] } }), the path being
 * node_modules/sieve-core/extensions/visual/source-plugin.cjs where the package is installed (its exports name no
 * subpath, so it is named by its file). Plain CommonJS with no dependencies, so any Babel 7 setup can load it.
 */
"use strict";
const { existsSync } = require("node:fs");
const { dirname, join, relative, resolve } = require("node:path");

const ATTR = "data-sieve-source";

function gitTop(from) {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

module.exports = function sieveSource({ types: t }, options = {}) {
  const tops = new Map();
  const rootFor = (file) => {
    if (options.root) return resolve(options.root);
    const dir = dirname(file);
    if (!tops.has(dir)) tops.set(dir, gitTop(dir) || process.cwd());
    return tops.get(dir);
  };
  return {
    name: "sieve-source",
    visitor: {
      JSXOpeningElement(path, state) {
        const node = path.node;
        if (node.name.type !== "JSXIdentifier" || !/^[a-z]/.test(node.name.name)) return;
        if (node.attributes.some((a) => a.type === "JSXAttribute" && a.name && a.name.name === ATTR)) return;
        const file = state.filename;
        if (!file || !node.loc) return;
        const where = relative(rootFor(file), file).replace(/\\/g, "/");
        node.attributes.push(t.jsxAttribute(t.jsxIdentifier(ATTR), t.stringLiteral(`${where}:${node.loc.start.line}:${node.loc.start.column + 1}`)));
      },
    },
  };
};
