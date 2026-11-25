# @evo-auth/server

Evo Auth on one Node process and one SQLite file, for apps with no Convex: the handler, a storage adapter and a runner for the clean-up jobs.

## Install

```
npm install @evo-auth/server @evo-auth/core
```

## Mount

Build the server and start its jobs. It needs Node `>=26.3 <27` for the built-in `node:sqlite`:

```ts mount=node
import { fromEnv, type AuthConfig } from "@evo-auth/core";
import { createServer, createSqliteStorage } from "@evo-auth/server";

// `config` is what validateConfig returned.
declare const config: AuthConfig;

const auth = createServer({
  config,
  secrets: fromEnv(process.env, "auth"),
  storage: createSqliteStorage({ path: "/var/lib/evo-auth/auth.db" }),
  listen: { port: 3000 },
  trustedProxies: ["127.0.0.1"],
});

await auth.start();
```

## Links

<!-- docs-links:start -->
- [Documentation](https://weyaisoft.github.io/evo-auth-docs/)
- [Changelog](https://weyaisoft.github.io/evo-auth-docs/changelog)
<!-- docs-links:end -->
