# @evo-auth/nextjs

Evo Auth for the Next.js App Router: server-side session reads, the proxy and the route handlers, in front of an Evo Auth server.

## Install

```
npm install @evo-auth/nextjs @evo-auth/react @evo-auth/core
```

## Mount

Create the auth module that your route handler and proxy import:

```ts mount=next-app file=lib/auth.ts
import "server-only";

import { github, validateConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/nextjs";

const authConfig = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });

// target is the server package's origin, which only your app reaches.
export const evo = createEvoAuth(authConfig, {
  target: "http://127.0.0.1:3011",
  clientAddress: (request: Request) => request.headers.get("x-forwarded-for") ?? "",
});
```

## Links

<!-- docs-links:start -->
- [Documentation](https://weyaisoft.github.io/evo-auth-docs/)
- [Changelog](https://weyaisoft.github.io/evo-auth-docs/changelog)
<!-- docs-links:end -->
