<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# Server API and hooks

This page is for a developer who needs to act on users from server code: read, list, ban, revoke sessions, edit metadata, delete. It also covers the hooks that run when a user is created, changed, deleted or signs in. No HTTP route exposes any of this, so it is for trusted code only.

## The entry points

| What | Call | Returns |
| --- | --- | --- |
| The auth endpoints | `createAuth(config, secrets, { logger?, clock? })` | `{ handler }` |
| One request | `auth.handler(request, { storage, connectionAddress? })` | `Promise<Response>` |
| The server API on a storage adapter | `createAuthApi(storage)` | `AuthApi` |
| The server API on Convex | `createAuthApi(components.evoauth, { config, hooks })` | `(ctx: AuthApiCtx) => AuthApi` |

On Convex you do not call `createAuth` yourself: `registerRoutes` does it for each request. See the [Convex guide](convex.md).

On Convex, annotate the result as `(ctx: AuthApiCtx) => AuthApi`. The generated `api` names your module and your module names the generated `api`, and the annotation breaks that type cycle:

```ts
const authApi: (ctx: AuthApiCtx) => AuthApi = createAuthApi(components.evoauth, { config: authConfig });
```

Then call it with the `ctx` of the function you are in: `authApi(ctx).banUser(userId)`. `getUser` and `listUsers` run with any function's `ctx`. Every other method writes, so it needs a mutation's, an action's or an HTTP action's `ctx`.

## The methods

| Method | What it does |
| --- | --- |
| `getUser(userId)` | The user, or `null`. |
| `listUsers({ cursor?, limit? })` | One page, in creation order. `limit` is 1 to `LIST_USERS_PAGE_LIMIT` (100), which is also the default. Pass the last page's `nextCursor` as `cursor`; `nextCursor` is `null` after the last page. |
| `banUser(userId)` | Ends every session of the user at once and refuses their sessions until `unbanUser`. |
| `unbanUser(userId)` | Lifts a ban. Sessions from before the ban stay ended. |
| `revokeSession(sessionId)` | Revokes one live session with the reason `admin`. |
| `revokeAllSessions(userId)` | Ends every session the user has now. |
| `setPublicMetadata(userId, metadata)` | Replaces `publicMetadata`. |
| `setPrivateMetadata(userId, metadata)` | Replaces `privateMetadata`. |
| `deleteUser(userId)` | Starts deleting the user: access ends at once and the rows are removed in batches. It asks for no reverification, because server code is trusted. |

Each method is one storage operation, so its effect is atomic and the hooks run inside it. Revoking, banning and deleting are flag-first: access ends at once and cleanup follows.

Answers that are not failures come back as outcomes, never thrown: `not_found` for an unknown id, and `already_ended` from `revokeSession` for a session that had already ended (revoked, expired, or its user banned, deleted or signed out everywhere). That call writes nothing. A wrong argument is a `TypeError`.

`AuthApiUser` has `id`, `displayName`, `avatarUrl`, `createdAt`, `updatedAt`, `publicMetadata`, `privateMetadata`, and `bannedAt`, `deletedAt` and `revokedAllAt` when set. Times are milliseconds since the epoch. `PublicUser` is the browser's view: the same without `privateMetadata`.

## Metadata

Pass your two metadata shapes once, as the type arguments of `createAuthApi`:

```ts
type PublicMeta = { plan: "free" | "pro" };
type PrivateMeta = { stripeCustomerId?: string };

const authApi = createAuthApi<PublicMeta, PrivateMeta>(components.evoauth, { config: authConfig });
```

Declare these types with `type`, not `interface`. A metadata value is a plain JSON object (`{ readonly [key: string]: JsonValue }`), and TypeScript does not treat an `interface` as assignable to that index-signature shape.

`publicMetadata` is returned to the signed-in user by `GET {basePath}/me`; `privateMetadata` never leaves the server. A metadata value must be a plain JSON object: own enumerable data properties holding only `null`, booleans, finite numbers, strings, arrays and plain objects, with no cycle. Anything else is a `TypeError`.

On Convex, a metadata key that starts with `$` or holds a non-ASCII character is refused by Convex itself, with its own message, and nothing is written.

## Hooks

A hook is one of your own internal mutations. The component calls it inside its own transaction, so a hook that throws discards every write of that operation, yours included.

| Hook | Receives |
| --- | --- |
| `onUserCreated` | `{ user }` |
| `onUserUpdated` | `{ user }` |
| `onUserDeleted` | `{ user }` |
| `onSignIn` | `{ user, sessionId }` |

Pass them to `registerRoutes` and `createAuthApi` as references: `hooks: { onUserCreated: internal.hooks.onUserCreated }`. Use `internalMutation`, so no client can call them. Validate the arguments with the two validators `@evo-auth/convex` exports:

```ts
import { evoSessionIdValidator, evoUserValidator } from "@evo-auth/convex";
import { internalMutation } from "./_generated/server.js";

export const onSignIn = internalMutation({
  args: { user: evoUserValidator, sessionId: evoSessionIdValidator },
  handler: async (ctx, { user }) => {
    await ctx.db.insert("hookLog", { hook: "onSignIn", userId: user._id });
  },
});
```

> A hook receives the stored document, so the user's id is `user._id`. The server API returns the API's view of a user, whose id is `user.id`. They are the same value under two names.

`evoUserValidator` is the component's stored user document, and `evoSessionIdValidator` is a string.

## Two copies of core

`instanceof AuthError` and `isValidatedConfig` rely on one installed copy of `@evo-auth/core`. If your dependency tree holds two copies, an error from one is not an instance of the other's class, and a config from one is refused by the other. `SecretsError` and `ConfigError` are type-only exports: check them by shape, not with `instanceof`.

## The routes your users call

The browser components call five self-service routes under `basePath`, all with a Bearer access token. They are listed in [Configuration](configuration.md#the-routes) with the other routes.

- `GET {basePath}/me`
- `GET {basePath}/sessions`
- `POST {basePath}/sessions/revoke`
- `POST {basePath}/sessions/revoke-all`
- `POST {basePath}/account/delete`

When `GET /sessions` is truncated, the components say "Showing your 100 most recent sessions" and offer sign-out everywhere, which is `POST {basePath}/sessions/revoke-all`. `UserProfile` always shows its "Sign out everywhere" button.
