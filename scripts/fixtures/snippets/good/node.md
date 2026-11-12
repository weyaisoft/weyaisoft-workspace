<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071 -->
# Mount on Node

Node's HTTP server needs a small adapter: it builds a `Request` from the incoming message and writes the `Response` back, with every `Set-Cookie` header kept as its own line.

```ts mount=node
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Auth } from "@evo-auth/core";
import type { Storage } from "@evo-auth/core/storage";

// Replace these two lines with imports from your own code: `auth` is what createAuth returned and `storage` is your
// storage adapter.
declare const auth: Auth;
declare const storage: Storage;

async function serve(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
  const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`);
  if (!url.pathname.startsWith("/auth/")) {
    outgoing.writeHead(404).end();
    return;
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    else if (value !== undefined) headers.set(name, value);
  }
  const hasBody = incoming.method !== "GET" && incoming.method !== "HEAD";
  const request = new Request(url, {
    method: incoming.method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(incoming) as ReadableStream<Uint8Array>, duplex: "half" } : {}),
  });
  const response = await auth.handler(request, {
    storage,
    connectionAddress: { source: "connection", address: incoming.socket.remoteAddress ?? null },
  });
  const answer: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") answer[name] = value;
  });
  answer["set-cookie"] = response.headers.getSetCookie();
  outgoing.writeHead(response.status, answer).end(new Uint8Array(await response.arrayBuffer()));
}

createServer((incoming, outgoing) => {
  serve(incoming, outgoing).catch(() => {
    outgoing.writeHead(500).end();
  });
}).listen(3000);
```
