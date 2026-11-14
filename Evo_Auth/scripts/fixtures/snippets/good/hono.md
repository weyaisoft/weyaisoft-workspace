<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071 -->
# Mount on Hono

One route on the path of `publicUrl` hands every request to the handler. With no proxy in front (`EVO_AUTH_PROXY_SECRET` unset) the handler needs the client's address in `connectionAddress`; it is required, and a runtime that reports no address gets a 503. This snippet reads the address with `getConnInfo` from `@hono/node-server/conninfo`, which is the Node adapter. On another runtime, import `getConnInfo` from that runtime's adapter; Hono's [conninfo helper](https://hono.dev/docs/helpers/conninfo) page lists them.

```ts mount=hono
import { Hono } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Auth } from "@evo-auth/core";
import type { Storage } from "@evo-auth/core/storage";

// Replace these two lines with imports from your own code: `auth` is what createAuth returned and `storage` is your
// storage adapter.
declare const auth: Auth;
declare const storage: Storage;

const app = new Hono();

app.all("/auth/*", (context) =>
  auth.handler(context.req.raw, {
    storage,
    connectionAddress: { source: "connection", address: getConnInfo(context).remote.address ?? null },
  }),
);

export default app;
```
