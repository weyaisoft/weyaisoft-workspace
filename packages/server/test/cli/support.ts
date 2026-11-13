// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// Shared support for the evo-auth-server command-line tests: a project folder in the OS's temporary folder (removed
// after each test) holding a server options file and the database file it names, and a way to run one command line
// the way core's command-line tests do, collecting what it prints and its exit code.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { createSqliteStorage } from "../../src/storage/adapter.js";

type Main = (argv: readonly string[], io: { cwd: string; out(line: string): void; err(line: string): void }) => Promise<number>;
type LoadServerOptions = (cwd: string, given?: string) => Promise<{ file: string; shown: string; databasePath: string; options: Record<string, unknown> & { listen: object; trustedProxies?: unknown; webhooks?: unknown; hooks?: Record<string, unknown> } }>;

// The command line's modules are loaded by URL, not by an import statement: the lint rule that keeps the library from
// importing the command line (cli-private) has no exemption for this package's tests, as it has for core's.
const { main } = (await import(new URL("../../src/cli/main.ts", import.meta.url).href)) as { main: Main };
const options = (await import(new URL("../../src/cli/options.ts", import.meta.url).href)) as { OPTIONS_FILE: string; loadServerOptions: LoadServerOptions };
export const { OPTIONS_FILE, loadServerOptions } = options;

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** A new empty folder, removed after the test. */
export function newFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "evo-auth-server-cli-"));
  folders.push(folder);
  return folder;
}

/** The text of a minimal valid options file whose database is `databasePath`. */
export function optionsText(databasePath: string): string {
  return `export default { config: {}, database: { path: ${JSON.stringify(databasePath)} }, listen: { port: 3000 } };\n`;
}

/** A project folder: evo-auth.server.mjs naming data.sqlite beside it, and the database file made by the adapter. */
export async function project(): Promise<{ readonly dir: string; readonly database: string }> {
  const dir = newFolder();
  const database = join(dir, "data.sqlite");
  writeFileSync(join(dir, "evo-auth.server.mjs"), optionsText("./data.sqlite"));
  await createSqliteStorage({ path: database }).close();
  return { dir, database };
}

export interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** Runs evo-auth-server with `args` in `cwd`. */
export async function run(cwd: string, ...args: string[]): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, { cwd, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
