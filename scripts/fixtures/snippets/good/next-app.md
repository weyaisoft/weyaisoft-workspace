# The files of a Next.js app

Two files of one app, compiled together: the auth module, and the proxy that imports it by its relative path.

```ts mount=next-app file=lib/auth.ts
import { github, validateConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/nextjs";

export const evo = createEvoAuth(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }), {
  target: "http://127.0.0.1:3011",
  clientAddress: (request) => request.headers.get("x-real-ip") ?? "",
});
```

```ts mount=next-app file=proxy.ts
import { evo } from "./lib/auth";

export const proxy = evo.proxy;
```
