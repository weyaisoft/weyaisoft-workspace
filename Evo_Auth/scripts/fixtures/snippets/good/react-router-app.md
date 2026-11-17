# The files of a React Router app

Two files of one app, compiled together: the auth module, which reads Vite's `import.meta.env`, and the auth route that
imports it by its relative path.

```ts mount=react-router-app file=app/lib/auth.server.ts
import { github, validateConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";

export const evo = createEvoAuth(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }), {
  target: "http://127.0.0.1:3011",
  policy: { inlineStyles: import.meta.env.DEV },
});
```

```ts mount=react-router-app file=app/routes/auth.ts
import { evo } from "../lib/auth.server";

export const loader = evo.authLoader;
export const action = evo.authAction;
```
