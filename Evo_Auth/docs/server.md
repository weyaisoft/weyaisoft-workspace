<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0116 REQ-0117 REQ-0118 REQ-0119 REQ-0120 REQ-0121 REQ-0123 ARC-0069 IMP-0080 -->
# The standalone server

This page is for an operator who runs Evo Auth without Convex. `@evo-auth/server` is Evo Auth on one Node process and one SQLite file: core's handler, a storage adapter, a runner for the clean-up jobs, and signed webhooks for an app whose database is somewhere else. It covers installing it, the options file, listening behind a proxy, mounting the handler in your own server, webhooks, the database file, upgrading, backup, running it as a service, and the logs.

## 1. What it is, and when to choose it

Every flow is core's: sign-in, sessions, refresh, the handshake, access tokens, the server API and hooks, the admin routes, linking, reverification, rate limits and the deletion chain behave as they do on Convex. The server package adds only the storage adapter, the migrations, the job runner, the webhook outbox and its delivery, the HTTP glue and the `evo-auth-server` command. `@evo-auth/react` is unchanged: your app mounts `createAuthProxy` towards the server, as it does towards Convex.

Choose the server when you have no Convex and want one machine, one process and one file you can copy. Choose [Convex](convex.md) when you already run it or need more than one process. The server is a single process: there is no replication, no second node and no other database.

It needs Node `>=26.3 <27`, because it uses the built-in `node:sqlite`. That is newer than the `evo-auth` command, which runs on Node `^22.18.0 || >=23.6.0`. Check the version on the machine that will run the server, and use the full path of the Node you mean:

```
node --version
command -v node
/opt/node-26/bin/node --version
```

The last line must print `v26.3.0` or later, and nothing from `v27`. A machine's `node` on the path is often older, so section 10 names the Node binary by its full path.

Signing in by an emailed code or link, and by a password, is core's too and works here as it does on Convex: `email.sender` is a function in the config, and the server's job runner sends the messages after the request has been answered (see [Email](email.md) and [Email and password](email-password.md)).

What this version does not have: a dashboard, other databases, more than one process, high availability, a container image, TLS of its own, session webhooks, a webhook page in the admin panel, and running as a Windows service.

## 2. Install and set up

Nothing is on npm. The tarballs are `evo-auth-core-0.1.0.tgz`, `evo-auth-server-0.1.0.tgz` and `evo-auth-react-0.1.0.tgz`. Install core first so that its command exists, then run `init` with `--server`:

```
npx @evo-auth/core init --server
```

It checks everything first and changes nothing if `evo-auth.config.ts`, `.env.example` or `evo-auth.server.mjs` already exists. Otherwise it writes `EVO_AUTH_SECRET`, `EVO_AUTH_PASSWORD_PEPPER` and `EVO_AUTH_SECOND_FACTOR_KEY` to `.env.local`, the config skeleton, `.env.example` and the server options file, then prints the install command with the server package in the place of the Convex one:

```
Wrote EVO_AUTH_SECRET, EVO_AUTH_PASSWORD_PEPPER and EVO_AUTH_SECOND_FACTOR_KEY to .env.local (mode 0600; on Windows the mode does not restrict access).
Wrote evo-auth.config.ts.
Wrote .env.example.
Wrote evo-auth.server.mjs.
Install the packages:
  npm install ./evo-auth-core-0.1.0.tgz ./evo-auth-server-0.1.0.tgz ./evo-auth-react-0.1.0.tgz
Next: evo-auth keys generate
```

`--convex` has no meaning for a server project: `init --server --convex` is refused. Run `npx @evo-auth/core keys generate` for the signing key, and register a provider as for any app ([Register a GitHub OAuth app](github-oauth-app.md)). The command line is on [its own page](command-line.md). For a deployment, the project folder (the config, the options file and its `node_modules`) goes to the server machine; this page uses `/opt/evo-auth`.

### The secrets

The server reads its secrets from environment variables and never from the options file. `fromEnv` refuses to start naming any that are missing or weak, and never a value.

| Variable | Needed |
| --- | --- |
| `EVO_AUTH_SECRET` | always |
| `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS` | always |
| `EVO_AUTH_{ID}_CLIENT_ID` and `EVO_AUTH_{ID}_CLIENT_SECRET` | for each provider in the config, with its id in upper case. `apple()` reads `EVO_AUTH_APPLE_CLIENT_ID` and `EVO_AUTH_APPLE_PRIVATE_KEY`, and `x()` has the id `twitter` (see [Sign-in providers](providers.md#the-twelve-named-providers)) |
| `EVO_AUTH_PASSWORD_PEPPER` | while `emailAuth.password` is on; see [Email and password](email-password.md#the-pepper) |
| `EVO_AUTH_SECOND_FACTOR_KEY` | while `secondFactor.enabled` is on; see [Two-step sign-in](second-factor.md#the-key) |
| `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` | optional: only during a rotation; see [Rotating secrets](rotating-secrets.md#replacing-evo_auth_second_factor_key) |
| `EVO_AUTH_PROXY_SECRET` | when an app server in front uses `createAuthProxy`; see section 4 |
| `EVO_AUTH_WEBHOOK_{ID}_SECRET` | for each webhook endpoint; see section 6 |
| `EVO_AUTH_WEBHOOK_{ID}_SECRET_PREVIOUS` | only while rotating a webhook secret |

`evo-auth init` makes `EVO_AUTH_SECRET`, `EVO_AUTH_PASSWORD_PEPPER` and `EVO_AUTH_SECOND_FACTOR_KEY` and `evo-auth keys generate` makes the two key variables, both into `.env.local`; a provider's pair comes from the provider. Every name and rule is on the [generated reference](reference/configuration.md#environment-variables). `.env.example` lists the `EVO_AUTH_*` names of the config and not the webhook ones, so add those yourself.

On a service, put the variables in a file only root can read, `/etc/evo-auth/evo-auth.env`, and let systemd load it (section 10). The signing key and the public key set are JSON, so wrap each of those two values in single quotes there. A systemd environment file strips unquoted double quotes:

```
EVO_AUTH_SECRET=<from .env.local>
EVO_AUTH_PASSWORD_PEPPER=<from .env.local, while passwords are on>
EVO_AUTH_SECOND_FACTOR_KEY=<from .env.local, while two-step sign-in is on>
EVO_AUTH_SIGNING_KEY='<from .env.local>'
EVO_AUTH_PUBLIC_KEYS='<from .env.local>'
EVO_AUTH_GITHUB_CLIENT_ID=<from the provider>
EVO_AUTH_GITHUB_CLIENT_SECRET=<from the provider>
```

`evo-auth-server check` reports each needed variable present or missing, by name. Section 10 shows how to run it with the service's own environment.

## 3. The options file

`evo-auth.server.mjs` is a JavaScript module whose default export is the options. Every `evo-auth-server` command reads it. `--options <file>` names another, and without it the command looks for `evo-auth.server.mjs` in the folder it runs in. A relative `database.path` is relative to the options file's own folder, so every command gives the same answer from any folder. The file is checked when it loads: a member it does not have, or one of the wrong type, is refused by name and never by value.

```js
// evo-auth server options.
import config from "./evo-auth.config.ts";

export default {
  config,
  database: { path: "/var/lib/evo-auth/auth.db" },
  listen: { host: "127.0.0.1", port: 3000 },
  trustedProxies: ["127.0.0.1"],
  webhooks: [{ id: "app", url: "https://app.example.com/webhooks/evo-auth" }],
  hooks: {},
};
```

| Member | What it is |
| --- | --- |
| `config` | The object `validateConfig` returned: the same module the app imports, so both read the same `publicUrl`, `basePath`, cookies and providers. Required. |
| `database.path` | The SQLite file. Required. `init --server` writes `./evo-auth.sqlite`; a service uses `/var/lib/evo-auth/auth.db` (section 7). The server creates the file when it is missing. |
| `listen.host` | Where to listen. `127.0.0.1` when left out. Anything that is not loopback is refused unless `listen.public` is `true`. |
| `listen.port` | Required, from 1 to 65535. |
| `listen.public` | `true` allows a host that is not loopback. There is no TLS: a proxy in front ends it. |
| `trustedProxies` | The exact IP addresses of the proxies whose `X-Forwarded-For` is believed. Empty when left out. |
| `webhooks` | The endpoints that receive signed webhooks, each `{ id, url, events? }`. None when left out. Section 6. |
| `hooks` | Your in-process hooks (`onUserCreated`, `onUserUpdated`, `onUserDeleted`, `onSignIn`), each run inside the operation's transaction, with the contract they have on Convex ([Server API and hooks](server-api.md)). |

The options file imports `evo-auth.config.ts`, which Node loads by stripping its types. `publicUrl` in that config is the address your users see, so it carries your site's origin and `basePath`. The server builds every request's URL from the origin of `publicUrl` and the path as sent, whatever `Host` header a proxy forwards.

## 4. Listening

The server listens on `127.0.0.1` unless told otherwise, and the port must be given. It has no TLS. Caddy or nginx on the same machine ends TLS, forwards to the loopback port, and tells the server who the client is.

It refuses to start, naming the setting, when:

- `listen.port` is missing, or is not a whole number from 1 to 65535.
- `listen.host` is not a loopback address and `listen.public` is not `true`.
- a `trustedProxies` entry is not an IPv4 or IPv6 address (no port, prefix length or zone).
- `cookies.devMode` is off and neither `EVO_AUTH_PROXY_SECRET` nor `trustedProxies` is set. Without one of them the server cannot tell who is calling.
- another server already holds the database file (section 12).

### Going live

`evo-auth init --server` writes a config for trying the server on one machine: `publicUrl: "http://localhost:3000/auth"` and `cookies: { devMode: true }`. For a real address, change both in `evo-auth.config.ts`: set `publicUrl` to the https address people reach (your site's origin plus `basePath`) and remove `cookies.devMode`. The two go together, and core's `validateConfig` refuses either one alone, naming the setting. `cookies.devMode` "needs publicUrl to be http on a loopback host (localhost, 127.0.0.0/8 or [::1])", and `publicUrl` "uses http, which is allowed only with cookies.devMode". That refusal comes from the config module, so a command reports that the options file could not be loaded; `node evo-auth.server.mjs` prints the `ConfigError` behind it. See [Configuration](configuration.md) for the settings.

With `devMode` off, `createServer` then refuses to start unless `EVO_AUTH_PROXY_SECRET` or `trustedProxies` is set. Its words: "outside cookies.devMode, set EVO_AUTH_PROXY_SECRET (requests through createAuthProxy) or trustedProxies (requests through a proxy that sets X-Forwarded-For), so each request's client address is known". The next section says which to choose. A new `publicUrl` also means a new callback URL, `{publicUrl}/{provider id}/callback`, to register with each provider.

### How the client address is found

Rate limits count per client address, so the server needs one it can believe. There are two ways, and you set one of them:

- **A proxy in front that sets `X-Forwarded-For`** (Caddy or nginx, with the browser talking to the server's own origin): list the proxy's address in `trustedProxies`. The address is the connection's own. Only when the connection comes from a listed proxy is the **rightmost** `X-Forwarded-For` entry used, the one that proxy wrote itself. An entry further left was written by whoever sent the request to the proxy. A listed proxy that sends no header leaves the request with no address, so core refuses it as `unavailable` and never counts it as the proxy's own. The entries and the connection's address are compared as normalised IP literals, so `::ffff:127.0.0.1` and `127.0.0.1` are one address.
- **An app server in front that uses `createAuthProxy`**: set the same `EVO_AUTH_PROXY_SECRET` on the app server and on the server. The address then comes only from the proxy's own headers, and a request that did not come through the proxy is refused with `proxy_refused`. `trustedProxies` plays no part in that mode. See [The proxy and the client address](proxy-and-client-address.md).

### Caddy

Unverified: nobody has run this example against the server. Caddy sends the client's address in `X-Forwarded-For` and gets TLS certificates by itself.

```
auth.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

With `trustedProxies: ["127.0.0.1"]`, because Caddy connects from the same machine.

### nginx

Unverified as well. Replace the certificate paths with yours. `$remote_addr` is the address nginx saw, written over any `X-Forwarded-For` the client sent:

```
server {
    listen 443 ssl;
    server_name auth.example.com;
    ssl_certificate     /etc/letsencrypt/live/auth.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/auth.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

Also with `trustedProxies: ["127.0.0.1"]`. Use `listen.public` only if the server itself must be reachable on another interface, for example a proxy on a different machine; then `trustedProxies` holds that machine's address.

A shared sign-in server ([hub](hub.md)) runs on this server too. It is its own public origin behind the proxy, with `trustedProxies` set.

## 5. Mounting the handler in your own Node server

`createServer` is what `evo-auth-server start` runs. You can also call it from your own code and use only its `handler`, the Fetch function, inside your own Node server:

```
createServer({ config, secrets, storage, listen, trustedProxies?, webhooks?, hooks?, logger? })
  returns { handler, start(), listen(), close() }
```

`config` is the validated config, `secrets` is `fromEnv(process.env, "auth")`, `storage` is `createSqliteStorage({ path })`, and `logger` receives event names and reason codes only. `listen` is still required and checked, even if you never call `listen()`.

**Nothing runs in the background until `start()` is called.** `handler` answers requests at once, but the clean-up jobs (the deletion chain's batches and the expired-row sweeps) and the webhook deliveries start only with `start()`. It takes the lease and starts both without binding a port, and it fails at boot when another server holds the lease. `listen()` calls `start()` for you, and `close()` stops everything. Call `start()` once, when your app boots.

`handler(request, { remoteAddress })` takes the connection's peer address from your server, so `trustedProxies` applies to it as it does to the server's own connections. Without `remoteAddress` only the proxy secret gives a request a client address, and a request with none gets 503.

```ts mount=node
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fromEnv, type AuthConfig } from "@evo-auth/core";
import { createServer, createSqliteStorage } from "@evo-auth/server";

// Replace these three lines with your own code: `config` is what validateConfig returned. The other two build the Fetch
// Request from the incoming message and write the Response back, as the Node block on the Handler mounts page does.
// The Request's URL is the origin of publicUrl followed by the request's path and query.
declare const config: AuthConfig;
declare function toRequest(incoming: IncomingMessage): Request;
declare function writeResponse(response: Response, outgoing: ServerResponse): Promise<void>;

const auth = createServer({
  config,
  secrets: fromEnv(process.env, "auth"),
  storage: createSqliteStorage({ path: "/var/lib/evo-auth/auth.db" }),
  listen: { port: 3000 }, // required and checked, but this app does its own listening
  trustedProxies: ["127.0.0.1"],
});

// Takes the lease and starts the clean-up jobs and webhook delivery.
await auth.start();

const web = createHttpServer((incoming, outgoing) => {
  const remoteAddress = incoming.socket.remoteAddress;
  auth
    .handler(toRequest(incoming), remoteAddress === undefined ? {} : { remoteAddress })
    .then((response) => writeResponse(response, outgoing))
    .catch(() => {
      outgoing.writeHead(500).end();
    });
});
web.listen(3000, "127.0.0.1");

// Stop accepting, let the requests in flight finish, release the lease.
process.once("SIGTERM", () => {
  web.close();
  void auth.close().then(() => process.exit(0));
});
```

## 6. Webhooks

An app whose database is somewhere else learns of user changes through signed webhooks in the [Standard Webhooks](https://www.standardwebhooks.com/) format, so existing receiver libraries work. There are no session events.

### Endpoints and secrets

List the endpoints in the options file, or on `createServer` as `webhooks`:

```js
webhooks: [{ id: "app", url: "https://app.example.com/webhooks/evo-auth" }],
```

- `id` is 2 to 32 characters, lower case letters and digits, starting with a letter, and unique.
- `url` is `https`, or `http` on `localhost`, `127.0.0.1` or `[::1]` only.
- `events` is optional: the list of event types the endpoint receives, each one of the nine below and none twice. An endpoint without it receives `user.created`, `user.updated` and `user.deleted` only, as it did before the organisation events existed, so a receiver built then, which refuses types it does not know, keeps working. An endpoint with a list receives exactly the types in it. An unknown or repeated name, or an empty list, refuses start, naming the endpoint and the place in the list.

```js
webhooks: [
  { id: "app", url: "https://app.example.com/webhooks/evo-auth" },
  { id: "orgs", url: "https://orgs.example.com/hook", events: ["organization.created", "organizationMembership.created"] },
],
```

Each endpoint has its own secret: `whsec_` and the base64 of 32 random bytes, in `EVO_AUTH_WEBHOOK_{ID}_SECRET` with the id in upper case (`EVO_AUTH_WEBHOOK_APP_SECRET` for `app`). The server reads it when it starts and refuses to start, naming the endpoint or the variable and never a value, when an endpoint breaks a rule or its secret is missing or malformed. Make one and give the same value to the receiver:

```
printf 'whsec_%s\n' "$(openssl rand -base64 32)"
```

To rotate a secret:

1. Make a new secret. On the server set `EVO_AUTH_WEBHOOK_APP_SECRET` to the new one and `EVO_AUTH_WEBHOOK_APP_SECRET_PREVIOUS` to the old one, and restart. Each delivery now carries two signatures in one header, the new secret's first, so a receiver that knows only the old secret still verifies it.
2. Give the receiver the new secret, with the old one beside it until step 3.
3. Remove `EVO_AUTH_WEBHOOK_APP_SECRET_PREVIOUS` from the server and restart.

### The events

| Event | When | `data` |
| --- | --- | --- |
| `user.created` | a user is created | `{ "user": <user> }` |
| `user.updated` | any change to a user's row or accounts except creation and deletion: name and metadata changes, a username chosen, changed or removed, ban, unban, revoke-all, link and unlink | `{ "user": <user> }` |
| `user.deleted` | a user is deleted | `{ "id": "<user id>" }` |
| `organization.created` | an organisation is created | `{ "organization": <organization> }` |
| `organization.updated` | an organisation's name, slug, image or public metadata changes | `{ "organization": <organization> }` |
| `organization.deleted` | an organisation is deleted | `{ "id": "<organization id>" }` |
| `organizationMembership.created` | a member is added: the creator at creation, `addMember`, or an accepted invitation | `{ "membership": <membership> }` |
| `organizationMembership.updated` | a member's role changes | `{ "membership": <membership> }` |
| `organizationMembership.deleted` | a member is removed or leaves, or their user is deleted | `{ "membership": <membership> }`, as it was |

The organisation and membership events are sent only to an endpoint whose `events` list names them. `<organization>` is `id`, `name`, `slug`, `imageUrl`, `createdBy`, `createdAt`, `updatedAt`, `memberCount` and `publicMetadata`: never `privateMetadata`. `<membership>` is `organizationId`, `userId`, `role`, `createdAt` and `updatedAt`. There are no invitation events: an accepted invitation is `organizationMembership.created`. Deleting an organisation sends `organization.deleted` only, so a receiver drops that organisation's memberships itself; deleting a user sends one `organizationMembership.deleted` for each of their memberships. A change to `memberCount` alone is not an `organization.updated`: the membership events carry it.

A change and its deliveries commit together or not at all. A change made with `evo-auth-server users` writes its deliveries as well; the running server sends them. The body is JSON, sent as it was stored on every attempt, with the time of the change in milliseconds:

```json
{
  "type": "user.updated",
  "timestamp": 1794571697940,
  "data": {
    "user": {
      "id": "kZ3x9QpWmT2vB8nLr4YdAe",
      "displayName": "Ada",
      "avatarUrl": null,
      "createdAt": 1794571600000,
      "updatedAt": 1794571697940,
      "publicMetadata": {},
      "privateMetadata": {},
      "email": "ada@example.com",
      "username": "ada"
    }
  }
}
```

`<user>` is the user as the [server API](server-api.md) returns it, so it carries `privateMetadata` and the email. Send webhooks only to endpoints you trust with that. `bannedAt`, `deletedAt` and `revokedAllAt` appear only when set. `username` is the user's [username](email-password.md#usernames) or `null`; `verifyWebhook` reads a delivery without it, from a server before this release, as `null`. A receiver keeps the row with the highest `user.updatedAt`.

Each request is a `POST` with `Content-Type: application/json` and three headers:

| Header | Value |
| --- | --- |
| `webhook-id` | The delivery's id, the same on every retry of that delivery. |
| `webhook-timestamp` | The time of this attempt, in seconds. |
| `webhook-signature` | `v1,` and the base64 HMAC-SHA256 of `{id}.{timestamp}.{body}` under the endpoint's secret. During a rotation a second `v1,` signature follows, separated by a space. |

### Delivery

Delivery is at least once, so the same delivery can arrive twice, for example when the server stops after sending and before it records the answer. Drop a repeat by its `webhook-id`. There is no ordering promise, so a `user.updated` can arrive after the `user.deleted` that followed it: a receiver that keeps the ids of deleted users can ignore it.

- Each attempt waits at most 10 seconds for an answer and follows no redirect. Any `2xx` counts as delivered. Anything else, a redirect included, is a failed attempt.
- After a failed attempt the next is due 5 seconds, 30 seconds, 2 minutes, 10 minutes, 30 minutes, 1 hour, 3 hours and 6 hours later in turn, then every 6 hours.
- A failed attempt 72 hours or more after the first attempt gives the delivery up: it is marked failed and kept. This is checked at an attempt, not on a timer, so with the 6-hour interval it happens at the first failure at or after the 72nd hour.
- Deliveries go out one at a time, earliest due first, across all endpoints. A slow endpoint, up to 10 seconds per attempt, delays the ones behind it.
- Deliveries for an endpoint that is no longer listed stay in the file and are not sent.
- Only the running server sends. A command never does, and a server whose lease is lost stops sending.

`evo-auth-server webhooks failed` lists the deliveries that gave up: id, endpoint, event type, when first tried (UTC) and attempts. `evo-auth-server webhooks redeliver <id>` makes one due again, with the same id, for the running server to send; an unknown id, or a delivery that is not failed, is refused. Fix the receiver first. Neither command needs a webhook secret: only the running server signs.

### A receiver

`verifyWebhook` in `@evo-auth/core` checks a delivery in any backend, with Web Crypto alone. It takes the secrets, the request's headers and the **raw body**. It refuses a timestamp more than 5 minutes from now, compares in constant time, accepts any listed secret, and checks the signature over the raw bytes before it parses anything. It returns the parsed event only after the signature passes, and throws `WebhookError` otherwise. Read the body as bytes before anything parses it: a body that was parsed and written back again will not verify.

```ts mount=node
import { verifyWebhook, WebhookError, type AuthApiUser } from "@evo-auth/core";

// Replace this declaration with your own code. `applyOnce` runs `change` and records `deliveryId` in one transaction,
// and does nothing when that id was recorded before.
declare function applyOnce(deliveryId: string, change: () => Promise<void>): Promise<void>;
declare function saveUser(user: AuthApiUser): Promise<void>; // keeps the row with the highest updatedAt
declare function removeUser(id: string): Promise<void>;

// The endpoint's secret, and during a rotation the old one beside it.
const secrets = [process.env["WEBHOOK_SECRET"], process.env["WEBHOOK_SECRET_PREVIOUS"]].filter(
  (secret): secret is string => secret !== undefined && secret !== "",
);

export async function receive(request: Request): Promise<Response> {
  const body = new Uint8Array(await request.arrayBuffer());
  try {
    const event = await verifyWebhook({ secrets, headers: request.headers, body });
    const deliveryId = request.headers.get("webhook-id") ?? "";
    await applyOnce(deliveryId, async () => {
      // An endpoint without an `events` list receives only these three; one that lists organisation events gets more.
      if (event.type === "user.deleted") await removeUser(event.data.id);
      else if (event.type === "user.created" || event.type === "user.updated") await saveUser(event.data.user);
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    // A forged, stale or malformed delivery is refused; the server counts it as a failed attempt.
    if (error instanceof WebhookError) return new Response(null, { status: 400 });
    throw error;
  }
}
```

## 7. The database file

The file is at `/var/lib/evo-auth/auth.db` on a service: the directory with mode `0700`, the file with mode `0600`, both owned by the user `evo-auth`. The server creates the file with mode `0600` on Linux, but the directory is yours to make:

```
sudo useradd --system --home-dir /var/lib/evo-auth --shell /usr/sbin/nologin evo-auth
sudo install -d -m 0700 -o evo-auth -g evo-auth /var/lib/evo-auth
```

**One server per file.** The server holds a lease on the file, and a second server on it refuses to start (section 12). Command-line commands open the file as well, and they never take the lease or run jobs. SQLite keeps the write-ahead log and its index beside the file (`auth.db-wal`, `auth.db-shm`), in the same directory.

**Every commit is on disk before it counts.** The server opens the file in WAL mode with a busy timeout of 5 seconds and `synchronous=FULL`, and these are fixed: there is no setting for them. A lost last commit is not harmless here. It could bring back a session that was revoked, undo a ban, or drop a revoke-all made after a compromise. A killed process mid-commit lost no committed row in the driver's test; a power cut was not tested.

**What that costs, measured once.** On one development machine with an NVMe SSD, `packages/server/test/throughput.mjs` ran core's rate-limit operation, one at a time through the server's queue with `synchronous=FULL`, at 466 operations a second. That is a measurement on that machine, not a promise and not a limit the server enforces. Your disk decides. Sign-ins and refreshes are the only requests that write.

A request that arrives while a command-line write holds the database past the busy timeout is answered like any other storage failure: `unavailable`, 503, with no `Retry-After`, and `handler.failed` in the log.

## 8. Upgrading

The file holds its schema version. A newer release can need an older file migrated, and the server does it when it starts. To do it as a step of its own, run this with the server stopped:

```
evo-auth-server migrate
```

Before it changes anything it copies the file beside itself, named `<file>.pre-v<N>-<timestamp>.bak`, where `N` is the version the file had and the timestamp is UTC to the second, for example `auth.db.pre-v1-20261113T104512Z.bak`. A name already taken gets `-2`, `-3` and so on, and no existing file is replaced. All the steps then run in one transaction, so a step that fails leaves the file at its old version and the copy in place. It prints one line, either that the file is already current or the version it moved from and to and the copy's name. A file already at the current version is left alone.

This release reads schema version 9. Version 4 adds the table of email challenges (the codes and links being waited for), version 5 the table of passwords, version 6 the table of second factors (authenticator secrets, sealed, and backup code hashes), version 7 the table of pending sign-ins (the step between a first factor and a second step) version 8 marks the rows passkey sign-up writes, with no table change, and version 9 adds the column and unique index of usernames, so a file from before them is migrated by the first start or `evo-auth-server migrate` of a release with them. The steps are on [Upgrading](upgrading.md#the-standalone-servers-sqlite-file).

A file a **newer** release wrote is refused, naming both versions, and nothing is changed: install the release that wrote it, or restore a backup. Run `migrate` with the server stopped: a migration that cannot get the file because another connection holds it is refused, with the file unchanged.

The upgrade order for a service:

1. Stop the server.
2. Install the new release into the project folder.
3. Run `evo-auth-server migrate`.
4. Start the server.

Release rules are on [Upgrading](upgrading.md).

## 9. Backup and restore

```
evo-auth-server backup /var/backups/evo-auth/auth-1.db
```

It writes a consistent copy of everything committed, with mode `0600`, and it is safe while the server runs. The destination must not exist, in a folder that does; an existing file, or the database file itself, is refused and never replaced. The copy is a normal database file.

**Restore only while the server is stopped.** The copy is in a different journal mode from the live file, which does not matter: the server sets WAL again when it opens it.

```
sudo systemctl stop evo-auth
sudo sh -c 'old=/var/lib/evo-auth/before-restore-$(date -u +%Y%m%dT%H%M%SZ) && mkdir "$old" && mv /var/lib/evo-auth/auth.db* "$old"/'
sudo install -m 0600 -o evo-auth -g evo-auth /var/backups/evo-auth/auth-1.db /var/lib/evo-auth/auth.db
sudo systemctl start evo-auth
```

Move the old file and its `-wal` and `-shm` files aside together, so that a leftover log never meets the restored file. The restored file brings back everything as it was at the backup, including the jobs not yet run and the deliveries not yet sent, so a receiver can see a delivery again: drop repeats by `webhook-id`. Users who signed in after the backup are signed out; see the [security model](security-model.md#the-twelve-limits), limit 10.

## 10. Running it as a service

On a service, three things are set by you: the user and directory (section 7), the Node binary, and the environment file (section 2). Install Node 26 where the service can read it, for example under `/opt/node-26`, from the Linux build on nodejs.org, and check it with `/opt/node-26/bin/node --version` as in section 1. The unit names Node by its full path and runs `bin.js` with it. Running the command by its own name would use the `node` on the path, which is often an older one.

The unit files, the timer, the backup script and the commands of sections 7 and 10 were run once by hand, on Ubuntu 24.04 with systemd 255 and Node 26.13.1, with the second example's paths in the place of the ones shown here. The restore commands of section 9 and the Caddy and nginx examples have not been run anywhere. The project's tests cover the server and its commands, not a machine set up this way, so install them, then use the checks at the end of this section.

`/etc/systemd/system/evo-auth.service`:

```ini
[Unit]
Description=Evo Auth server
After=network-online.target
Wants=network-online.target

[Service]
User=evo-auth
Group=evo-auth
WorkingDirectory=/opt/evo-auth
EnvironmentFile=/etc/evo-auth/evo-auth.env
ExecStart=/opt/node-26/bin/node /opt/evo-auth/node_modules/@evo-auth/server/dist/cli/bin.js start --options /opt/evo-auth/evo-auth.server.mjs
Restart=on-failure
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/evo-auth

[Install]
WantedBy=multi-user.target
```

`ProtectSystem=strict` makes the whole file system read-only for the service except what `ReadWritePaths` lists, so the database directory is the only place it can write. `Restart=on-failure` restarts it after a crash. A crashed server leaves its lease for up to 30 seconds, and a server that starts before it lapses refuses and exits, so `RestartSec=10` lets systemd try again until it does. A normal stop releases the lease and the next start is at once.

`systemctl stop` sends SIGTERM (SIGINT is handled the same way). The server stops accepting connections, lets the requests in flight finish, stops the background work, releases the lease and exits with code 0, which `Restart=on-failure` does not restart.

### The backup timer

`/opt/evo-auth/backup.sh`, mode `0755`. The destination must not exist, so the name carries the time:

```sh
#!/bin/sh
set -eu
cd /opt/evo-auth
exec /opt/node-26/bin/node node_modules/@evo-auth/server/dist/cli/bin.js backup \
  "/var/backups/evo-auth/auth-$(date -u +%Y%m%dT%H%M%SZ).db" --options /opt/evo-auth/evo-auth.server.mjs
```

`/etc/systemd/system/evo-auth-backup.service`:

```ini
[Unit]
Description=Back up the Evo Auth database

[Service]
Type=oneshot
User=evo-auth
Group=evo-auth
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/evo-auth /var/backups/evo-auth
ExecStart=/opt/evo-auth/backup.sh
```

`/etc/systemd/system/evo-auth-backup.timer`:

```ini
[Unit]
Description=Back up the Evo Auth database every day

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```

Make the backup folder, then load and start everything:

```
sudo install -d -m 0700 -o evo-auth -g evo-auth /var/backups/evo-auth
sudo systemctl daemon-reload
sudo systemctl enable --now evo-auth.service evo-auth-backup.timer
```

The service reads the database to back it up, so it needs the same write access to `/var/lib/evo-auth` as the server. Nothing removes old backups: each is as big as the database, and keeping or pruning them is yours. Copy them off the machine as well.

Check it:

```
systemctl status evo-auth
journalctl -u evo-auth
ls -ld /var/lib/evo-auth
ls -l /var/lib/evo-auth
```

The directory shows `drwx------` and the file `-rw-------`, both owned by `evo-auth`.

`start` prints one line when it is up: `evo-auth-server is listening on http://127.0.0.1:3000, database /var/lib/evo-auth/auth.db.` It goes to the journal with the rest.

Run the `evo-auth-server` commands as the user `evo-auth`, so that the file and the log beside it keep their owner. A command that opens the file as root can leave a root-owned log the service cannot write. `backup`, `migrate`, `users` and `webhooks` need no secret and no environment, so a plain shell is enough:

```
cd /opt/evo-auth
sudo -u evo-auth /opt/node-26/bin/node node_modules/@evo-auth/server/dist/cli/bin.js webhooks failed
```

Only `start` and `check` read the secrets. Run `check` with the service's environment, as the same user, through systemd. It changes nothing and exits `1` when something is missing or wrong:

```
sudo systemd-run --quiet --wait --pipe --collect -p User=evo-auth -p WorkingDirectory=/opt/evo-auth \
  -p EnvironmentFile=/etc/evo-auth/evo-auth.env \
  /opt/node-26/bin/node /opt/evo-auth/node_modules/@evo-auth/server/dist/cli/bin.js check
```

Its report lists the options file, the database file with its schema version beside the version this release reads, the runner lease (free, or held until a time), each webhook endpoint's URL and the event types it receives, and each secret by variable name as present, never by value. Each problem is a line starting `PROBLEM:`, and the last line says `Everything the server needs is in place.` or how many problems it found. A line starting `WARNING:` is not a problem. While `secondFactor.enabled` is off and users still have a confirmed second factor, `check` prints one with their count, saying those factors are not being enforced, and still exits `0` (see [Two-step sign-in](second-factor.md#switch-it-on)).

## 11. Logs

The server writes core's line format: `[evo-auth] <event>`, or `[evo-auth] <event> <reason code>` where there is one. A line carries event names and reason codes only: never a user, an address, an endpoint, a URL, a delivery or the body. The lines go through `console.warn`, which is standard error, and systemd sends both streams to the journal, which keeps them: `journalctl -u evo-auth -f`, or `journalctl -u evo-auth -g 'webhook\.'` for one family.

| Event | Meaning |
| --- | --- |
| `runner.lease_lost` | The server found its lease was another server's. It keeps serving, and the background work has stopped. It is logged once, and nothing retakes the lease: restart the server, and make sure no second server runs on the file. |
| `runner.failed` | The runner's own transaction failed (renewing the lease, finding the next job). |
| `job.cleanup_batch.failed` | A batch of the deletion chain failed. |
| `job.sweep_rate_limits.failed`, `job.sweep_auth_events.failed`, `job.sweep_sessions.failed`, `job.sweep_auth_codes.failed` | An expired-row sweep failed. |
| `job.sweep_email_challenges.failed` | A sweep of expired email challenges failed. |
| `job.sweep_second_factors.failed` | A sweep of authenticator secrets that were never confirmed failed. |
| `job.sweep_signin_challenges.failed` | A sweep of expired pending sign-ins failed. |
| `job.send_email_challenge.failed` | The email job failed before it saved the hashes of a code or link, so it runs again. A failed send is not this event: it is core's `email.send_failed`, and is not retried. |
| `job.unknown.failed` | A stored job names an operation the runner does not know. |
| `webhook.attempt_failed` | One delivery attempt was not answered with a `2xx`; another follows. |
| `webhook.delivery_failed` | A delivery was given up and marked failed. |
| `webhook.loop_failed` | A transaction of the delivery loop failed outside any send. |
| `handler.failed` | A request met a storage failure and was answered `unavailable`. |
| `server.request_failed` | The glue could not write a response. |

A failing job is not given up. It runs again after 1 second, 5 seconds, 30 seconds and 2 minutes, then every 10 minutes, and a job behind it that is due runs meanwhile. The line is written at each failure. A job's row is the record that its work is not done.

## 12. Things to know

- **A failed `listen()` needs a new server object.** When binding fails, for example the port is taken, the object refuses a second `listen()`, and it still holds the lease and the storage. Call `close()` on it, then make a new storage and a new `createServer` call before trying again.
- **A second server on the same file refuses to start until the first one's lease lapses.** The lease is renewed every 10 seconds and lasts 30. After a clean stop it is released at once; after a crash it lapses on its own.
- **`backup`, `users` and `webhooks` open the file as the server does.** An older file is migrated first, with its copy beside it as in section 8, and a newer file is refused. Only `start` creates a missing file; the other commands refuse a path with no file. `check` only reads: it never migrates, and reports an older file as a problem.
- **There is no container image.** Run it as a service as in section 10.
- **There is no TLS in the server.** Caddy or nginx ends it (section 4).
- **An email waiting to be sent can be lost in a crash.** The runner sends a code or link after the request has been answered, outside any transaction. A crash between saving the hashes and calling `email.sender` loses that one message, and the person presses "Send a new code". Nothing is sent twice. See [Email](email.md#limits-on-a-send).
- **A clean-up that was waiting finishes after a restart.** Jobs are stored in the database in the same transaction as the change that scheduled them, so a deletion whose clean-up had not run is finished once the server starts again.

## The commands

Every command, its options, a user id that starts with a hyphen and the exit codes (`0` done, `1` refused or failed, `2` unknown command or option) are on [the command line page](command-line.md#evo-auth-server). Run them as in section 10. In short:

- `start`, `migrate` and `backup <dest>` are sections 4, 8 and 9. `check` is section 10.
- `users ban|unban|delete <id>` work while the server runs and while it is stopped, and need no secret. A ban writes its `user.updated` delivery rows, and the app's `hooks` run.
- `users second-factor remove <id>` removes a user's second factor and ends their sessions, for someone locked out; it needs no secret either (see [Two-step sign-in](second-factor.md#recovery)).
- `webhooks failed` and `webhooks redeliver <id>` are section 6.
- The commands that write (`users`, `webhooks redeliver`) create their delivery rows and never send them: the running server does. Only `start` takes the lease or runs jobs, so the clean-up of a deleted user waits for a running server.

## See also

- [Security model](security-model.md#the-standalone-server): the client address rules, webhook signing and the file's permissions.
- [The command line](command-line.md): `evo-auth init --server`, `keys` and `check`, and the `evo-auth-server` commands.
- [The proxy and the client address](proxy-and-client-address.md)
- [Handler mounts](handler-mounts.md): the Node adapter the snippet in section 5 leaves out.
- [Server API and hooks](server-api.md)
- [The shared sign-in server](hub.md)
- [Upgrading](upgrading.md)
