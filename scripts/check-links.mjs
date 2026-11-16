// Link check for the guides and the docs site (review 21, A3). Node built-ins only; it builds nothing and starts no
// process.
//
//   pnpm check:links    check every guide under docs/, then run every fixture under scripts/fixtures/links and require
//                       its stated outcome
//
// What it reads: every .md file under docs/ except docs/spikes/ (the site leaves the spikes out) and the two pages the
// site writes at build time (docs/index.md and docs/changelog.md, each marked on its first line by
// site/scripts/prepare.mjs). Links inside fenced code blocks and code spans are not links and are not read.
//
// What it fails on, one line each, naming the file, the line, the link and what is wrong:
//   missing-file     a relative link points at a file that does not exist
//   missing-anchor   a link's #anchor matches no heading of its target page (or of its own page, for #anchor alone)
//                    under GitHub's slug rule, which the site uses too (githubSlug below, imported by
//                    site/.vitepress/config.mts), so a link that works here works on GitHub and on the site alike
//   outside-docs     a relative link leaves docs/, which the site does not publish
//   into-spikes      a link points into docs/spikes/, which the site leaves out
// A link to a page the site writes (changelog.md, index.md) is checked against that page's source: CHANGELOG.md or
// site/home.md. Links with a scheme (https:, mailto:) are not checked.
//
// Each fixture directory holds a docs/ tree in miniature and is checked as if it were the repository: one passing tree,
// and one failing tree per kind of fault, which must fail with that fault and no other.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "links");
const GENERATED_MARKER = "<!-- Written by site/scripts/prepare.mjs";
// Pages the site writes into docs/ at build time, and the file each is copied from.
const SITE_PAGES = new Map([
  ["changelog.md", "CHANGELOG.md"],
  ["index.md", join("site", "home.md")],
]);

// Each fixture: directory name, and the text its failure must contain (null: it must pass).
const FIXTURES = [
  ["good", null],
  ["missing-file", 'docs/guide.md:5: the link "setup.md" points at docs/setup.md, which does not exist'],
  ["missing-anchor", 'docs/guide.md:5: the link "server.md#_8-upgrading" names #_8-upgrading, which no heading of docs/server.md has'],
  ["outside-docs", 'docs/guide.md:5: the link "../README.md" leaves docs/, which the site does not publish'],
  ["into-spikes", 'docs/guide.md:5: the link "spikes/timing.md" points into docs/spikes/, which the site leaves out'],
];

// GitHub's heading slug (github-slugger): lower case, every character that is not a letter, a mark, a number, a
// connector (such as _), a hyphen or a space removed, then each space made a hyphen. Unlike VitePress's default it
// keeps a leading digit as it is, so "8. Upgrading" is #8-upgrading on GitHub and on the site.
export function githubSlug(text) {
  return String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

// The text of a heading as the Markdown renderer gives it to the slug rule: the words and the code spans, without the
// emphasis marks, link targets, images and HTML tags.
export function headingText(source) {
  const parts = source.split(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/);
  let text = "";
  for (let index = 0; index < parts.length; index++) {
    if (index % 3 === 2) {
      const code = parts[index];
      text += /^ .* $/.test(code) && code.trim() !== "" ? code.slice(1, -1) : code;
    } else if (index % 3 === 0) {
      text += parts[index]
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/<[^>]+>/g, "")
        .replace(/\\([!-/:-@[-`{-~])/g, "$1")
        .replace(/(?<!)(?:\*+|~~)/g, "")
        .replace(/(^|[^\p{L}\p{N}])_+/gu, "$1")
        .replace(/(?<!)_+(?=[^\p{L}\p{N}]|$)/gu, "")
        .replace(//g, "")
        .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name) =>
          name[0] === "#" ? String.fromCodePoint(Number.parseInt(name.slice(name[1] === "x" || name[1] === "X" ? 2 : 1), name[1] === "x" || name[1] === "X" ? 16 : 10)) : (ENTITIES[name.toLowerCase()] ?? whole),
        );
    }
  }
  return text.trim();
}

// The lines of a Markdown file with fenced code blocks blanked, so neither their headings nor their links are read.
function proseLines(markdown) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let fence = null;
  return lines.map((line) => {
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === null && opener !== null) {
      fence = opener[1];
      return "";
    }
    if (fence !== null) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = null;
      return "";
    }
    return line;
  });
}

// Every anchor a page offers: one per heading, a repeated slug numbered -1, -2 and on, as GitHub and the site do.
export function headingSlugs(markdown) {
  const slugs = new Set();
  for (const line of proseLines(markdown)) {
    const heading = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading === null) continue;
    const base = githubSlug(headingText(heading[1] ?? ""));
    let slug = base;
    for (let count = 1; slugs.has(slug); count++) slug = `${base}-${count}`;
    slugs.add(slug);
  }
  return slugs;
}

// Every link target of a page with its line number: inline links and images, and reference definitions.
export function linksOf(markdown) {
  const found = [];
  proseLines(markdown).forEach((line, index) => {
    const prose = line.replace(/(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (span) => " ".repeat(span.length));
    for (const match of prose.matchAll(/!?\[(?:[^[\]]|\[[^\]]*\])*\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
      found.push({ target: match[1], line: index + 1 });
    }
    const definition = /^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(prose);
    if (definition !== null) found.push({ target: definition[1], line: index + 1 });
  });
  return found;
}

const toPosix = (path) => path.split(sep).join("/");

function markdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(path));
    else if (entry.isFile() && entry.name.endsWith(".md")) files.push(path);
  }
  return files.sort();
}

// Checks the docs/ tree under treeRoot. Returns { checked, problems }, one line per problem.
export function checkTree(tree) {
  const treeRoot = resolve(tree);
  const docs = join(treeRoot, "docs");
  if (!existsSync(docs)) return { checked: 0, problems: [`${toPosix(relative(root, docs)) || "docs"} does not exist`] };
  const spikes = join(docs, "spikes");
  // The marker is the first line, or the first after the page's front matter.
  const isGenerated = (path) =>
    SITE_PAGES.has(toPosix(relative(docs, path))) && readFileSync(path, "utf8").replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").startsWith(GENERATED_MARKER);
  const sources = markdownFiles(docs).filter((path) => !path.startsWith(spikes + sep) && !isGenerated(path));
  const slugCache = new Map();
  const slugsOf = (path) => {
    if (!slugCache.has(path)) slugCache.set(path, headingSlugs(readFileSync(path, "utf8")));
    return slugCache.get(path);
  };
  const problems = [];
  for (const file of sources) {
    const label = toPosix(relative(treeRoot, file));
    for (const { target, line } of linksOf(readFileSync(file, "utf8"))) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) continue;
      const say = (problem) => problems.push(`${label}:${line}: the link "${target}" ${problem}`);
      const hash = target.indexOf("#");
      const pathPart = hash === -1 ? target : target.slice(0, hash);
      let anchor = hash === -1 ? null : target.slice(hash + 1);
      try {
        anchor = anchor === null ? null : decodeURIComponent(anchor);
      } catch {
        // A malformed escape is compared as written.
      }
      let decodedPath = pathPart;
      try {
        decodedPath = decodeURIComponent(pathPart);
      } catch {
        // As written.
      }
      const resolved = pathPart === "" ? file : decodedPath.startsWith("/") ? join(treeRoot, decodedPath) : resolve(dirname(file), decodedPath);
      const inDocs = toPosix(relative(docs, resolved));
      if (decodedPath.startsWith("/") || inDocs.startsWith("../") || inDocs === "..") {
        say("leaves docs/, which the site does not publish");
        continue;
      }
      if (resolved === spikes || resolved.startsWith(spikes + sep)) {
        say("points into docs/spikes/, which the site leaves out");
        continue;
      }
      // A page the site writes is checked against the file it is copied from.
      const sitePage = SITE_PAGES.get(inDocs);
      const real = sitePage !== undefined && (!existsSync(resolved) || isGenerated(resolved)) ? join(treeRoot, sitePage) : resolved;
      if (!existsSync(real) || (statSync(real).isDirectory() && !existsSync(join(real, "index.md")))) {
        say(`points at ${toPosix(relative(treeRoot, resolved))}, which does not exist`);
        continue;
      }
      if (anchor === null || anchor === "") continue;
      const page = statSync(real).isDirectory() ? join(real, "index.md") : real;
      if (!page.endsWith(".md")) {
        say(`names #${anchor} on ${toPosix(relative(treeRoot, page))}, which is not a page with headings`);
        continue;
      }
      if (!slugsOf(page).has(anchor)) say(`names #${anchor}, which no heading of ${toPosix(relative(treeRoot, resolved === file ? file : resolved))} has`);
    }
  }
  return { checked: sources.length, problems };
}

function report(label, problems) {
  for (const problem of problems) console.log(`  FAIL ${label}: ${problem}`);
  return problems.length === 0;
}

function checkFixtures() {
  let ok = true;
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const entry of readdirSync(fixtureRoot)) {
    if (!known.has(entry)) ok = report(`fixture ${entry}`, ["it is not listed in this script"]) && ok;
  }
  for (const [name] of FIXTURES) {
    if (!existsSync(join(fixtureRoot, name))) ok = report(`fixture ${name}`, ["its directory is missing"]) && ok;
  }
  if (!ok) return false;
  for (const [name, expected] of FIXTURES) {
    const { problems } = checkTree(join(fixtureRoot, name));
    if (expected === null) {
      if (problems.length > 0) return report(`fixture ${name} should pass but`, problems);
      console.log(`  ok   fixture ${name} passes`);
    } else {
      // The stated fault must be named, and no other: a fixture that also fails for another reason proves nothing.
      if (problems.length !== 1 || !problems[0].includes(expected)) {
        return report(`fixture ${name} did not fail only with "${expected}"; it`, problems.length > 0 ? problems : ["passed"]);
      }
      console.log(`  ok   fixture ${name} fails: ${problems[0]}`);
    }
  }
  return true;
}

function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  if (args.length > 0) {
    console.error(`check-links: unknown argument ${args.join(" ")}; this check takes none`);
    return 1;
  }
  console.log("Links between the guides:");
  const { checked, problems } = checkTree(root);
  if (!report("docs", problems)) return 1;
  console.log(`  ok   ${checked} guides: every relative link reaches a published page and every #anchor a heading`);
  console.log("Fixtures (each must behave as stated):");
  if (!checkFixtures()) return 1;
  console.log("check-links: the guides and every fixture behaved as required");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
