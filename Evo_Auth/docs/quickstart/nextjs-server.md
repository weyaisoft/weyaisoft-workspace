# Quickstart: Next.js with the standalone server

This page takes you from an empty folder to a Next.js app where you sign up with an email address and a password and land on a signed-in page. It uses the standalone Evo Auth server, which keeps its users in a SQLite file on your machine. You make no account anywhere and need no mail service or OAuth app.

## Before you start

- **Node 26.3 or newer.** The server uses Node's built-in SQLite.
- **pnpm.**
- **git.** `init` refuses to run in a folder that is not a git repository, because it checks that git ignores the file it writes your secrets to.

The commands below are for a Unix shell (macOS, Linux, or WSL). Run each block as a whole. Steps 7 and 8 each need their own terminal, so keep this one for the rest.

Step 2 installs from the npm registry, so it works once Evo Auth has been published there.

## The steps

### 1. Create the app

```
pnpm create next-app@16.4.6 my-app --yes --use-pnpm
cd my-app
test -d .git || git init
```

`--yes` accepts the create command's defaults (TypeScript and the App Router) and asks nothing. The last line starts a git repository only if the create command did not.

### 2. Install the packages

```
pnpm add @evo-auth/core@0.1.0 @evo-auth/react@0.1.0 @evo-auth/server@0.1.0 @evo-auth/nextjs@0.1.0
```

### 3. Run init

```
pnpm exec evo-auth init --stack nextjs-server
```

`init` writes these files and refuses, changing nothing, if any of them already exists. If your app keeps its `app` folder inside `src/`, the files below that sit in `app/`, `lib/` and `proxy.ts` go inside `src/` too.

- `.env.local`, holding the signing keys and secrets it made. No other file holds a secret.
- `evo-auth.config.ts`: email and password sign-up, no provider, and a development sender that prints each code in a terminal instead of sending mail.
- `evo-auth.server.mjs`: the server's options. It loads `.env.local` and listens on `127.0.0.1:3001`.
- `lib/auth.ts`, `proxy.ts` and `app/auth/[...path]/route.ts`: the proxy that relays `/auth/*` from your app to the server, and the request proxy that sets the page headers.
- `app/sign-in/page.tsx` and `app/sign-up/page.tsx`.
- `server.mjs`: the app's own server, which loads `.env.local` and starts Next.js. It sets the client address from the connection, so no client can choose the address the rate limits see.

It then prints the edits it does not make itself. Steps 4 to 6 are those edits. It also prints a line for `.gitignore`, which keeps the server's database out of git. Add it now:

```
echo 'evo-auth.sqlite*' >> .gitignore
```

### 4. Import the provider

In `app/layout.tsx`, add these lines with the other imports:

```tsx
import "@evo-auth/react/styles.css";
import { publicConfig } from "@evo-auth/core";
import { AuthProvider } from "@evo-auth/nextjs/client";
import authConfig from "../evo-auth.config";
import { evo } from "../lib/auth";
```

The two relative paths are for a project with `app/` at its top. With `app/` inside `src/`, use `"../../evo-auth.config"` and `"../lib/auth"`, as `init` printed them.

### 5. Read the session

In the same file, add this line below the imports:

```tsx
export const instant = false;
```

The layout reads the session for every request, so no page is prerendered, and this line tells Next.js that is intended. Step 1's `next.config.ts` turns on `cacheComponents`, which needs it; in an app without `cacheComponents`, leave it out.

Then make `RootLayout` an `async` function and add this line first in its body:

```tsx
const auth = await evo.getAuth();
```

### 6. Wrap the page

In the same file, find the `<body>`. It renders `{children}`. Wrap that in `AuthProvider`:

```tsx
<AuthProvider initialState={auth} publicConfig={publicConfig(authConfig)}>{children}</AuthProvider>
```

### 7. Start the auth server

In a second terminal, in `my-app`:

```
cd my-app
pnpm exec evo-auth-server start
```

It creates `evo-auth.sqlite` and listens on `http://127.0.0.1:3001`. Leave it running. This is the terminal where the sign-up code appears.

### 8. Start the app

In a third terminal, in `my-app`:

```
cd my-app
node server.mjs --dev
```

Use this command, not `pnpm dev`: `server.mjs` is what sets the client address.

### 9. Sign up

Open `http://localhost:3000/sign-up`. Enter an email address and a password of at least 15 characters that is not a well-known phrase (the form shows both rules: it refuses a password found in a known data breach), and press **Create account**. The page asks for a code and stays on the same page: leave it open. The server's terminal from step 7 has printed a message with the code: type it in on that page and press **Create account** again. The page then says **You are signed in**.

## If something goes wrong

- **`init` says a file already exists.** Move that file aside and run it again. `init` never overwrites or edits a file.
- **`init` says the env file is not ignored by git.** Add `.env.local` to `.gitignore`, then run it again.
- **No code appears.** The code is printed only by the terminal that runs `evo-auth-server start`, never the one that runs the app.

## Where to go next

- [The Next.js guide](../nextjs.md) explains the files `init` wrote.
- [Email and password](../email-password.md) covers password rules and reset.
- [Email codes and links](../email.md) shows how to replace the development sender before you deploy.
- [Register a GitHub OAuth app](../github-oauth-app.md) adds GitHub sign-in.
