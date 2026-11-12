// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// Proof that the suite's servers listen on the loopback address only. For each port, a connection to 127.0.0.1 must
// open (the control that the port is really serving); then a connection to the same port on every non-internal address
// of this machine must be refused with ECONNREFUSED. A timeout, an open connection or any other error fails, naming
// the address and the port. Only the ports handed in are tried, and every attempt is closed straight away.

import net from "node:net";
import os from "node:os";

/** How long one attempt may take: Windows tries a refused connection again for about two seconds before it reports it. */
const ATTEMPT_MS = 8_000;

/** The interface table os.networkInterfaces() returns. */
export type InterfaceTable = ReturnType<typeof os.networkInterfaces>;

/**
 * Every non-internal address in `table` (by default this machine's), IPv4 and IPv6, each once, as a host to connect
 * to; IPv6 link-local ones carry their scope.
 */
export function nonLoopbackAddresses(table: InterfaceTable = os.networkInterfaces()): string[] {
  const hosts: string[] = [];
  for (const entries of Object.values(table)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      const scoped = entry.family === "IPv6" && entry.scopeid !== undefined && entry.scopeid !== 0 && entry.address.toLowerCase().startsWith("fe80:");
      hosts.push(scoped ? `${entry.address}%${entry.scopeid}` : entry.address);
    }
  }
  return [...new Set(hosts)];
}

/** What one connection attempt gave: "open", an error code, or "timeout". */
function attempt(host: string, port: number): Promise<string> {
  return new Promise((done) => {
    const socket = net.connect({ host, port });
    const finish = (result: string): void => {
      socket.destroy();
      done(result);
    };
    socket.setTimeout(ATTEMPT_MS, () => finish("timeout"));
    socket.once("connect", () => finish("open"));
    socket.once("error", (error: NodeJS.ErrnoException) => finish(error.code ?? error.name));
  });
}

/** The result of a bind check: one line per address and port tried, and the addresses tried. */
export interface BindCheckReport {
  readonly addresses: readonly string[];
  readonly lines: readonly string[];
}

/**
 * Checks that each port answers on 127.0.0.1 and refuses every address in `addresses` (by default every non-internal
 * address of this machine). Throws, naming each address and port that did not refuse, or each port that does not answer
 * on the loopback address. An empty address list tries nothing and returns an empty report.
 */
export async function checkLoopbackOnly(ports: readonly number[], addresses: readonly string[] = nonLoopbackAddresses()): Promise<BindCheckReport> {
  const silent = (await Promise.all(ports.map(async (port) => ({ port, result: await attempt("127.0.0.1", port) })))).filter(({ result }) => result !== "open");
  if (silent.length > 0) throw new Error(`the bind check's control failed: ${silent.map(({ port, result }) => `port ${port} on 127.0.0.1 gave ${result}`).join("; ")}`);
  const tries = addresses.flatMap((host) => ports.map((port) => ({ host, port })));
  const results = await Promise.all(tries.map(async ({ host, port }) => ({ host, port, result: await attempt(host, port) })));
  const open = results.filter(({ result }) => result !== "ECONNREFUSED");
  if (open.length > 0) {
    throw new Error(`a server of this run does not refuse a non-loopback address: ${open.map(({ host, port, result }) => `${host} port ${port} gave ${result}`).join("; ")}`);
  }
  return { addresses, lines: results.map(({ host, port }) => `${host} port ${port}: refused`) };
}
