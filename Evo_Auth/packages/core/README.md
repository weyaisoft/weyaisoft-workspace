# @evo-auth/core

Evo Auth's sign-in protocol, crypto and configuration, with no runtime dependency. It also holds the `evo-auth` command (`init`, `keys generate`, `check`) and the request handler that every other Evo Auth package builds on.

## Install

```
npm install @evo-auth/core
```

## Mount

Mount the handler on any runtime that speaks `Request` and `Response`. This is Hono:

```ts mount=hono
import { Hono } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Auth } from "@evo-auth/core";
import type { Storage } from "@evo-auth/core/storage";

// `auth` is what createAuth returned and `storage` is your storage adapter.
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

## Links

<!-- docs-links:start -->
- [Documentation](https://weyaisoft.github.io/evo-auth-docs/)
- [Changelog](https://weyaisoft.github.io/evo-auth-docs/changelog)
<!-- docs-links:end -->
