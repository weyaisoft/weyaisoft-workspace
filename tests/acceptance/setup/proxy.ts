// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// A loopback HTTP proxy for the production cookie run (ARC-0032): a browser launched with this proxy reaches the
// named hosts on port 443 through a CONNECT tunnel to the probe's HTTPS server, so no hosts file, DNS setting or
// certificate store changes. Every other CONNECT and every plain request is refused, so the browser reaches nothing
// else. Run with Node: node proxy.ts --target 127.0.0.1:PORT --host NAME [--host NAME ...]. It prints one JSON line
// {"ready":true,"port":N} when listening, one JSON line per CONNECT, and exits when its standard input ends.

import { createServer } from "node:http";
import { type Socket, connect } from "node:net";

function readArgs(argv: readonly string[]): { targetHost: string; targetPort: number; hosts: Set<string> } {
  let target: string | undefined;
  const hosts = new Set<string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`proxy: ${flag} needs a value`);
    if (flag === "--target") target = value;
    else if (flag === "--host") hosts.add(value.toLowerCase());
    else throw new Error(`proxy: unknown argument ${flag}`);
  }
  const match = target === undefined ? null : /^(127\.0\.0\.1):(\d{1,5})$/.exec(target);
  if (match === null) throw new Error("proxy: --target must be 127.0.0.1:PORT");
  if (hosts.size === 0) throw new Error("proxy: give at least one --host");
  return { targetHost: match[1] as string, targetPort: Number(match[2]), hosts };
}

const { targetHost, targetPort, hosts } = readArgs(process.argv.slice(2));
const sockets = new Set<Socket>();
const log = (event: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify(event)}\n`);
};

const server = createServer((request, response) => {
  log({ event: "request", allowed: false, url: request.url ?? "" });
  response.writeHead(403, { "content-length": "0", connection: "close" }).end();
});

server.on("connection", (socket: Socket) => {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
});

server.on("connect", (request, client: Socket, head: Buffer) => {
  const authority = request.url ?? "";
  const colon = authority.lastIndexOf(":");
  const host = (colon < 0 ? authority : authority.slice(0, colon)).toLowerCase();
  const port = colon < 0 ? "" : authority.slice(colon + 1);
  const allowed = hosts.has(host) && port === "443";
  log({ event: "connect", host, port, allowed });
  client.on("error", () => client.destroy());
  if (!allowed) {
    client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
    return;
  }
  const upstream = connect(targetPort, targetHost, () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  sockets.add(upstream);
  upstream.once("close", () => {
    sockets.delete(upstream);
    client.destroy();
  });
  upstream.on("error", () => client.destroy());
  client.once("close", () => upstream.destroy());
});

function shutdown(): void {
  for (const socket of sockets) socket.destroy();
  server.close(() => process.exit(0));
}

process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.stdin.resume();

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("proxy: no port");
  log({ ready: true, port: address.port });
});
