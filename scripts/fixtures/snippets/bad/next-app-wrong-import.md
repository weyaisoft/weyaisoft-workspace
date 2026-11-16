# A file of the app importing a name another file does not export

The proxy imports `evo`, but the auth module exports `auth`: compiled together, the check must fail on the proxy.

```ts mount=next-app file=lib/auth.ts
import { github, validateConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/nextjs";

export const auth = createEvoAuth(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }), {
  target: "http://127.0.0.1:3011",
  clientAddress: (request) => request.headers.get("x-real-ip") ?? "",
});
```

```ts mount=next-app file=proxy.ts
import { evo } from "./lib/auth";

export const proxy = evo.proxy;
```
