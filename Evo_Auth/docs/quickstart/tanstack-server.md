# Quickstart: TanStack Start with the standalone server

This page takes you from an empty folder to a TanStack Start app where you sign up with an email address and a password and land on a signed-in page. It uses the standalone Evo Auth server, which keeps its users in a SQLite file on your machine. You make no account anywhere and need no mail service or OAuth app.

## Before you start

- **Node 26.3 or newer.** The server uses Node's built-in SQLite.
- **pnpm.**
- **git.** `init` refuses to run in a folder that is not a git repository, because it checks that git ignores the file it writes your secrets to.

The commands below are for a Unix shell (macOS, Linux, or WSL). Run each block as a whole. Steps 7 and 8 each need their own terminal, so keep this one for the rest.

Step 2 installs from the npm registry, so it works once Evo Auth has been published there.

## The steps

### 1. Create the app

```
pnpm create @tanstack/start@0.59.61 my-app --yes
cd my-app
test -d .git || git init
```

`--yes` accepts the create command's defaults and asks nothing. The create command may end with a line saying `@tanstack/intent install` did not run successfully: ignore it. The last line starts a git repository only if the create command did not.

### 2. Install the packages

```
pnpm add @evo-auth/core@0.1.0 @evo-auth/react@0.1.0 @evo-auth/server@0.1.0
```

### 3. Run init

```
pnpm exec evo-auth init --stack tanstack-server
```

`init` writes these files and refuses, changing nothing, if any of them already exists:

- `.env.local`, holding the signing keys and secrets it made. No other file holds a secret.
- `evo-auth.config.ts`: email and password sign-up, no provider, and a development sender that prints each code in a terminal instead of sending mail.
- `evo-auth.server.mjs`: the server's options. It loads `.env.local` and listens on `127.0.0.1:3001`.
- `src/lib/evo-auth.server.ts` and `src/routes/auth/$.ts`: the proxy that relays `/auth/*` from your app to the server.
- `src/middleware/evo-auth.ts`, and `src/start.ts` if your app has none: the request middleware. If your app already has a `src/start.ts`, `init` prints the one line to add to it.
- `src/components/evo-auth-root.tsx`, `src/routes/sign-in.tsx` and `src/routes/sign-up.tsx`.

It then prints the edits it does not make itself. Steps 4 to 6 are those edits. It also prints a line for `.gitignore`, which keeps the server's database out of git. Add it now:

```
echo 'evo-auth.sqlite*' >> .gitignore
```

### 4. Import the root component

In `src/routes/__root.tsx`, add this line with the other imports:

```tsx
import { EvoAuthRoot, loadAuthState } from "../components/evo-auth-root";
```

### 5. Add the loader

In the same file, add these two lines to the options object that `createRootRoute` is called with, beside `head` and `shellComponent`:

```tsx
loader: () => loadAuthState(),
shouldReload: false,
```

### 6. Wrap the page

In the same file, find the `<body>` in the root document. It renders `{children}`. Wrap that in `EvoAuthRoot`, and leave `<Scripts />` after it:

```tsx
<EvoAuthRoot>{children}</EvoAuthRoot>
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
pnpm dev
```

### 9. Sign up

Open `http://localhost:3000/sign-up`. Enter an email address and a password of at least 15 characters that is not a well-known phrase (the form shows both rules: it refuses a password found in a known data breach), and press **Create account**. The page asks for a code and stays on the same page: leave it open. The server's terminal from step 7 has printed a message with the code: type it in on that page and press **Create account** again. The page then says **You are signed in**.

## If something goes wrong

- **`init` says a file already exists.** Move that file aside and run it again. `init` never overwrites or edits a file.
- **`init` says the env file is not ignored by git.** Add `.env.local` to `.gitignore`, then run it again.
- **The sign-up page shows an error about `evoAuthMiddleware`.** The app's `src/start.ts` does not list the middleware: add the line `init` printed.
- **No code appears in the server's terminal.** The code is printed only by the terminal that runs `evo-auth-server start`, never the one that runs `pnpm dev`.

## Where to go next

- [Handler mounts](../handler-mounts.md) and [the standalone server](../server.md) explain the files `init` wrote.
- [Email and password](../email-password.md) covers password rules and reset.
- [Email codes and links](../email.md) shows how to replace the development sender before you deploy.
- [Register a GitHub OAuth app](../github-oauth-app.md) adds GitHub sign-in.
