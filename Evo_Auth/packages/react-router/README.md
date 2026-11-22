# @evo-auth/react-router

Evo Auth for React Router in framework mode: the middleware, the auth route that relays to the Evo Auth server, and server-side session reads for loaders and actions.

## Install

```
npm install @evo-auth/react-router @evo-auth/react @evo-auth/core
```

## Mount

Create the auth module that your root route and auth route import. The `.server` suffix keeps it out of the browser bundle:

```ts mount=react-router-app file=app/lib/auth.server.ts
import { github, validateConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";

const authConfig = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });

// target is the Evo Auth server's origin, which only your app reaches.
export const evo = createEvoAuth(authConfig, { target: "http://127.0.0.1:3011" });
```

## Links

<!-- docs-links:start -->
- [Documentation](https://weyaisoft.github.io/evo-auth-docs/)
- [Changelog](https://weyaisoft.github.io/evo-auth-docs/changelog)
<!-- docs-links:end -->
