// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// A tiny HTTP server on 127.0.0.1 for the fetch case: /slow answers after three seconds, /redirect answers 302 to /ok,
// /ok answers 200. It prints "listening <port>" once ready and runs until its parent ends it.

import { createServer } from "node:http";

const server = createServer((request, response) => {
  if (request.url === "/slow") {
    const timer = setTimeout(() => response.end("slow"), 3_000);
    response.on("close", () => clearTimeout(timer));
    return;
  }
  if (request.url === "/redirect") {
    response.writeHead(302, { Location: "/ok" }).end();
    return;
  }
  if (request.url === "/ok") {
    response.end("ok");
    return;
  }
  response.writeHead(404).end();
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  console.log(`listening ${typeof address === "object" && address !== null ? address.port : 0}`);
});
