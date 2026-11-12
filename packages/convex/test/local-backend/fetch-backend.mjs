// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// Downloads the pinned Convex local backend for this platform, checks it and unpacks it into the repository's
// ignored scratch, where the local-backend suite looks for it. The suite itself never downloads.
//
// The pinned release and, for each platform, the asset's name and SHA-256 and the unpacked executable's name and
// SHA-256 are in backend-release.json beside this script; another platform is one more row there. A platform with no
// row, a download whose SHA-256 differs from the pinned one, an archive without an entry of exactly the executable's
// name, and an executable whose SHA-256 differs from the pinned one are each refused, and nothing is left installed:
// the executable is checked in memory, written beside its place, checked again on disk and only then renamed into it.
// The request carries no header beyond what fetch sends by default, so nothing about this repository leaves the
// machine. The archive is a plain zip read with node:zlib, so no unpacking dependency is needed. installBackend takes
// the fetch function as an argument, so its checks can be tested on local archives with no network.

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

const HERE = import.meta.dirname;
const REPO_ROOT = resolve(HERE, "..", "..", "..", "..");

/** The pinned release table. */
export const release = JSON.parse(readFileSync(join(HERE, "backend-release.json"), "utf8"));

/** This machine's platform key in the release table. */
export const currentPlatform = `${process.platform}-${process.arch}`;

/** The folder the unpacked backends live under. */
export const BIN_ROOT = join(REPO_ROOT, "temp", "local-backend", "bin");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The file named `name` from a zip archive held in memory, or null when the archive has no such entry. */
function unzipEntry(archive, name) {
  // The end-of-central-directory record is in the last 64 KiB + 22 bytes; find its signature from the end.
  let end = -1;
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 65_557); at -= 1) {
    if (archive.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("the downloaded archive is not a zip file");
  const entries = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  for (let i = 0; i < entries; i += 1) {
    if (archive.readUInt32LE(at) !== 0x02014b50) throw new Error("the downloaded archive has a damaged central directory");
    const method = archive.readUInt16LE(at + 10);
    const compressedSize = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    const commentLength = archive.readUInt16LE(at + 32);
    const localHeader = archive.readUInt32LE(at + 42);
    const entryName = archive.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (entryName !== name) continue;
    if (compressedSize === 0xffffffff || size === 0xffffffff) throw new Error(`${name} is stored as a zip64 entry, which this script does not read`);
    if (archive.readUInt32LE(localHeader) !== 0x04034b50) throw new Error("the downloaded archive has a damaged local header");
    const dataStart = localHeader + 30 + archive.readUInt16LE(localHeader + 26) + archive.readUInt16LE(localHeader + 28);
    const data = archive.subarray(dataStart, dataStart + compressedSize);
    const content = method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : null;
    if (content === null) throw new Error(`${name} uses zip compression method ${method}, which this script does not read`);
    if (content.length !== size) throw new Error(`${name} unpacked to the wrong size`);
    return content;
  }
  return null;
}

/**
 * Downloads, checks and installs one platform's backend; returns the installed executable's path. `fetchFn` is
 * called with the asset's URL and nothing else. Throws, naming what failed and never a value, when the platform has
 * no row, the download fails, the archive's SHA-256 or the executable's differs from the row, or the archive has no
 * entry named exactly as the row's executable.
 */
export async function installBackend({ table = release, platform = currentPlatform, fetchFn = fetch, binRoot = BIN_ROOT } = {}) {
  const row = table.platforms[platform];
  if (row === undefined) {
    throw new Error(`no pinned Convex backend for ${platform}: add its asset name and both SHA-256 values to backend-release.json`);
  }
  const target = join(binRoot, table.version, platform, row.executable);
  const response = await fetchFn(`${table.downloadBase}/${table.version}/${row.asset}`);
  if (!response.ok) throw new Error(`the download answered ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = sha256(archive);
  if (digest !== row.sha256) throw new Error(`the downloaded ${row.asset} has SHA-256 ${digest}, not the pinned ${row.sha256}; nothing was installed`);
  const executable = unzipEntry(archive, row.executable);
  if (executable === null) throw new Error(`${row.asset} holds no entry named ${row.executable}; nothing was installed`);
  const unpacked = sha256(executable);
  if (unpacked !== row.executableSha256) {
    throw new Error(`${row.executable} in ${row.asset} has SHA-256 ${unpacked}, not the pinned ${row.executableSha256}; nothing was installed`);
  }
  mkdirSync(dirname(target), { recursive: true });
  const partial = `${target}.partial`;
  rmSync(partial, { force: true });
  // Whatever fails from here (the write, the check on disk, removing the old target or the rename), the partial file
  // is removed before the error goes on, so nothing half-written is left beside the target.
  try {
    writeFileSync(partial, executable);
    if (sha256(readFileSync(partial)) !== row.executableSha256) throw new Error(`${row.executable} did not write intact; nothing was installed`);
    if (process.platform !== "win32") chmodSync(partial, 0o755);
    rmSync(target, { force: true });
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  return target;
}

async function main() {
  const row = release.platforms[currentPlatform];
  if (row !== undefined) console.log(`fetching ${row.asset} of ${release.version}`);
  const target = await installBackend();
  console.log(`the archive and the executable matched their pinned SHA-256; installed ${target}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().catch((error) => {
    console.error(`local-backend:fetch: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

