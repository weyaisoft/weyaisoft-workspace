// SPDX-License-Identifier: MIT
// The docs site's build step, run before VitePress (`pnpm --filter site build`). Node built-ins only.
//
// It writes, and git ignores, everything the site needs that is not a guide:
//   docs/changelog.md                    the root CHANGELOG.md, copied with its links rewritten to site paths (never an
//                                        include). A missing or empty CHANGELOG.md, or a relative link in it that points
//                                        outside docs/, fails the build.
//   docs/index.md                        the start page, copied from site/home.md.
//   site/.vitepress/generated/tokens.css the product's own --evo-* tokens, light and dark, read from
//                                        packages/react/src/styles.css, so the site cannot drift from the components.
//   site/.vitepress/generated/site.json  the version the site documents (the four packages' shared version), whether
//                                        the build is a release (HEAD carries the tag evo-auth/v<version>) and the code
//                                        colours for the highlighter.
// The two pages carry a first line that marks them as written here; a file without it is never overwritten, so a page
// someone adds to docs/ by hand under either name stops the build instead of being lost.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(site, "..");
const docs = join(root, "docs");
const generated = join(site, ".vitepress", "generated");
const MARKER = "<!-- Written by site/scripts/prepare.mjs at build time. Not committed: edit the source it names. -->";
const PACKAGES = ["core", "convex", "react", "server"];

// A page this script wrote: the marker is its first line, or the first line after its front matter.
const isGeneratedText = (text) => text.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").startsWith(MARKER);

class PrepareError extends Error {}
const fail = (message) => {
  throw new PrepareError(message);
};

function writeGeneratedPage(name, body, source) {
  const path = join(docs, name);
  if (existsSync(path) && !isGeneratedText(readFileSync(path, "utf8"))) {
    fail(`docs/${name} exists and was not written by this script; the site writes that page from ${source}. Move the hand-written page to another name.`);
  }
  // Front matter must stay the first thing in the file, so the marker goes after it when there is one.
  const frontMatter = /^---\n[\s\S]*?\n---\n/.exec(body);
  const head = frontMatter === null ? "" : frontMatter[0];
  writeFileSync(path, `${head}${MARKER}\n<!-- Source: ${source} -->\n\n${body.slice(head.length)}`);
}

// ---- the changelog page ----

// A relative link in CHANGELOG.md is written from the repository root. A link into docs/ becomes the site page beside
// docs/changelog.md; any other relative link would be dead on the site, so it fails the build.
export function rewriteChangelog(text) {
  const body = text.replace(/\r\n?/g, "\n");
  if (body.replace(/<!--[\s\S]*?-->/g, "").trim() === "") fail("CHANGELOG.md is empty; the site's changelog page is copied from it");
  const outside = [];
  const rewritten = body.replace(/(\]\(\s*)([^)\s]+)/g, (whole, open, target) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) return whole;
    const path = target.replace(/^\.\//, "");
    if (path.startsWith("docs/") && !path.startsWith("docs/spikes/")) return open + path.slice("docs/".length);
    outside.push(target);
    return whole;
  });
  if (outside.length > 0) fail(`CHANGELOG.md links to ${outside.join(", ")}, which the site does not publish (only docs/, without docs/spikes/)`);
  return rewritten;
}

function writeChangelog() {
  const path = join(root, "CHANGELOG.md");
  if (!existsSync(path)) fail("CHANGELOG.md is missing; the site's changelog page is copied from it");
  writeGeneratedPage("changelog.md", rewriteChangelog(readFileSync(path, "utf8")), "CHANGELOG.md");
}

// ---- the version ----

function sharedVersion() {
  const versions = PACKAGES.map((name) => {
    const manifest = JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8"));
    return [name, manifest.version];
  });
  const distinct = new Set(versions.map(([, version]) => version));
  if (distinct.size !== 1 || typeof versions[0][1] !== "string") {
    fail(`the packages do not share one version (${versions.map(([name, version]) => `${name} ${version}`).join(", ")}); the site documents one`);
  }
  return versions[0][1];
}

// A release build is one whose HEAD carries the release tag. Anything else (main between releases, a branch, a copy
// with no git) documents main and carries the banner.
function isRelease(version) {
  try {
    const tags = execFileSync("git", ["tag", "--points-at", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    return tags.split(/\r?\n/).includes(`evo-auth/v${version}`);
  } catch {
    return false;
  }
}

// ---- the product's tokens ----

// The body of the first `selector {` block at or after `from`, by brace depth.
function blockAfter(css, selector, from = 0) {
  const start = css.indexOf(selector, from);
  if (start === -1) return null;
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < css.length; index++) {
    if (css[index] === "{") depth++;
    else if (css[index] === "}" && --depth === 0) return { body: css.slice(open + 1, index), end: index };
  }
  return null;
}

function declarations(body) {
  const found = new Map();
  for (const match of body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--evo-[a-z0-9-]+)\s*:\s*([^;]+);/g)) found.set(match[1], match[2].trim());
  return found;
}

// Every token the site's theme and highlighter read. A rename in styles.css fails the build here, not as a stray
// default colour on a page.
const NEEDED = [
  ...["0", "25", "50", "75", "100", "200", "300", "400", "500", "600", "700", "800", "900"].map((step) => `--evo-color-neutral-${step}`),
  ...["bg", "bg-subtle", "bg-hover", "canvas", "text", "text-muted", "text-subtle", "border", "border-subtle", "border-strong"].map((role) => `--evo-color-${role}`),
  ...["accent", "accent-hover", "accent-subtle", "accent-border", "accent-text", "on-accent", "focus-ring"].map((role) => `--evo-color-${role}`),
  ...["danger", "danger-subtle", "danger-border", "success", "success-subtle", "success-border", "warning", "warning-subtle", "warning-border", "info", "info-subtle", "info-border"].map((role) => `--evo-color-${role}`),
  ...["bg", "border", "gutter", "key", "string", "number", "literal", "punct"].map((role) => `--evo-color-code-${role}`),
  "--evo-color-scrim",
  "--evo-shadow-sm",
  "--evo-shadow-md",
  "--evo-shadow-lg",
  ...["xs", "sm", "control", "md", "lg"].map((size) => `--evo-radius-${size}`),
  "--evo-font-family",
  "--evo-font-family-display",
  "--evo-font-family-mono",
  "--evo-duration",
  "--evo-ease",
];

export function readTokens(css) {
  const light = blockAfter(css, ":where(.evo-root) {");
  const media = css.indexOf("@media (prefers-color-scheme: dark)");
  const dark = media === -1 ? null : blockAfter(css, ":where(.evo-root) {", media);
  if (light === null || dark === null) fail("packages/react/src/styles.css no longer has the light and dark :where(.evo-root) token blocks the site reads");
  const lightTokens = declarations(light.body);
  const darkTokens = declarations(dark.body);
  const missing = NEEDED.filter((name) => !lightTokens.has(name));
  if (missing.length > 0) fail(`packages/react/src/styles.css no longer declares ${missing.join(", ")}, which the site's theme reads`);
  return { light: lightTokens, dark: darkTokens };
}

// Resolves var(--evo-…) chains against a theme, for the colours the highlighter needs as literal values.
function resolveValue(name, theme, fallback) {
  let value = theme.get(name) ?? fallback.get(name);
  for (let hops = 0; value !== undefined && hops < 8; hops++) {
    const reference = /^var\((--evo-[a-z0-9-]+)\)$/.exec(value);
    if (reference === null) return value;
    value = theme.get(reference[1]) ?? fallback.get(reference[1]);
  }
  return fail(`the token ${name} does not resolve to a value`);
}

function codeColours(theme, fallback) {
  const pick = (role) => resolveValue(`--evo-color-${role}`, theme, fallback);
  return {
    bg: pick("code-bg"),
    text: pick("text"),
    key: pick("code-key"),
    string: pick("code-string"),
    number: pick("code-number"),
    literal: pick("code-literal"),
    punct: pick("code-punct"),
    comment: pick("code-gutter"),
  };
}

function writeTokens(tokens, release) {
  const lines = (map) => [...map].map(([name, value]) => `  ${name}: ${value};`).join("\n");
  const css = [
    "/* Written by site/scripts/prepare.mjs from packages/react/src/styles.css. Not committed. */",
    // The unreleased banner's height, so the fixed nav and sidebar sit below it from the first paint.
    `:root {\n  --evo-site-banner-height: ${release ? "0px" : "32px"};\n${lines(tokens.light)}\n}`,
    `.dark {\n${lines(tokens.dark)}\n}`,
    "",
  ].join("\n");
  writeFileSync(join(generated, "tokens.css"), css);
}

function main() {
  mkdirSync(generated, { recursive: true });
  const version = sharedVersion();
  const release = isRelease(version);
  const tokens = readTokens(readFileSync(join(root, "packages", "react", "src", "styles.css"), "utf8"));
  writeTokens(tokens, release);
  writeFileSync(
    join(generated, "site.json"),
    `${JSON.stringify({
      version,
      release,
      accent: resolveValue("--evo-color-accent", tokens.light, tokens.light),
      onAccent: resolveValue("--evo-color-on-accent", tokens.light, tokens.light),
      code: { light: codeColours(tokens.light, tokens.light), dark: codeColours(tokens.dark, tokens.light) } }, null, 2)}\n`,
  );
  writeChangelog();
  writeGeneratedPage("index.md", readFileSync(join(site, "home.md"), "utf8").replace(/\r\n?/g, "\n"), "site/home.md");
  console.log(`site: documents ${version}${release ? "" : " (unreleased: documents main)"}; wrote docs/changelog.md, docs/index.md and the tokens`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof PrepareError ? `site: ${error.message}` : (error?.stack ?? String(error)));
    process.exitCode = 1;
  }
}
