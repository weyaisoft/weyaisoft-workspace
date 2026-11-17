// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0034 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 REQ-0004 REQ-0005 REQ-0006 REQ-0048 REQ-0063 REQ-0073 ARC-0002 ARC-0028 IMP-0005
// Copies non-TypeScript assets into each package's dist after tsc -b (Node built-ins only).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { workspacePackages } from "../tests/acceptance/exports/surface.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const assets = [
  ["packages/react/src/styles.css", "packages/react/dist/styles.css"],
  // The notice for the provider marks core carries (review 14 section 15.1) ships inside core's package.
  ["TRADEMARKS.md", "packages/core/dist/TRADEMARKS.md"],
];

// Each published package ships the root LICENSE: the copies are git-ignored (/packages/*/LICENSE).
for (const [directory] of workspacePackages(root)) assets.push(["LICENSE", `${directory}/LICENSE`]);

for (const [from, to] of assets) {
  const source = resolve(root, from);
  if (!existsSync(source)) {
    console.error(`copy-assets: ${from} is missing`);
    process.exit(1);
  }
  const target = resolve(root, to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  console.log(`copy-assets: ${from} -> ${to}`);
}
