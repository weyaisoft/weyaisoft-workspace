// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// pnpm test:local-backend [--record]: runs the local-backend suite through vitest.local.config.ts in this process. The
// one option, --record, rewrites recorded-facts.json with what the run measured; any other argument is refused.

import { fileURLToPath } from "node:url";
import { startVitest } from "vitest/node";

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const unknown = args.find((arg) => arg !== "--record");
if (unknown !== undefined) {
  console.error(`test:local-backend: unknown argument ${JSON.stringify(unknown)}; the only option is --record`);
  process.exit(2);
}
if (args.includes("--record")) process.env["EVO_LOCAL_BACKEND_RECORD"] = "1";

const started = Date.now();
const vitest = await startVitest("test", [], {
  config: fileURLToPath(new URL("../../vitest.local.config.ts", import.meta.url)),
  run: true,
  watch: false,
});
await vitest?.close();
console.log(`test:local-backend: ${((Date.now() - started) / 1000).toFixed(1)} s`);
// A process the teardown could not stop would keep this one alive; exiting runs the setup's exit handler, which ends
// every registered process through its handle, and keeps the exit code the run set.
process.exit();
