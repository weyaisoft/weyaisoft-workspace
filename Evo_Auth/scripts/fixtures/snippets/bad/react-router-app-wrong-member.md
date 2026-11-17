# A React Router app that uses a member createEvoAuth does not have

The auth route destructures `authRoute`, which the package does not have (its two members are `authLoader` and
`authAction`), so the app's files must fail to compile together.

```ts mount=react-router-app file=app/lib/auth.server.ts
import { github, validateConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";

export const evo = createEvoAuth(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }), {
  target: "http://127.0.0.1:3011",
});
```

```ts mount=react-router-app file=app/routes/auth.ts
import { evo } from "../lib/auth.server";

export const loader = evo.authRoute.loader;
```
