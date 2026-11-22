# @evo-auth/convex

The Convex component and server API for Evo Auth: it stores users, sessions and keys in your Convex deployment and mounts the auth routes as HTTP actions.

## Install

```
npm install @evo-auth/convex @evo-auth/core
```

## Mount

Mount the routes in `convex/http.ts`:

```ts mount=convex
import { httpRouter } from "convex/server";
import { github, validateConfig } from "@evo-auth/core";
import { registerRoutes } from "@evo-auth/convex";
import { components } from "./_generated/api.js";

const http = httpRouter();

registerRoutes(http, components.evoauth, {
  config: validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }),
});

export default http;
```

## Links

<!-- docs-links:start -->
- [Documentation](https://weyaisoft.github.io/evo-auth-docs/)
- [Changelog](https://weyaisoft.github.io/evo-auth-docs/changelog)
<!-- docs-links:end -->
