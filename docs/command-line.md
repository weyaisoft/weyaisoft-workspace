<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# The `evo-auth` command line

This page is for the developer or operator who sets up, checks and rotates keys. The command is the `bin` entry of `@evo-auth/core`: after you install the package, run it with `npx evo-auth`. It uses only Node's own modules.

```
evo-auth <command> [options]
evo-auth --help
```

| Command | What it does |
| --- | --- |
| `init` | Writes `evo-auth.config.ts` and `.env.example`, writes a new `EVO_AUTH_SECRET` to the env file, and prints the command that installs the release tarballs. |
| `keys generate` | Makes a signing key and writes `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS` to the env file. |
| `keys rotate` | Stages a new signing key. Signing does not change. |
| `keys activate <kid>` | Moves signing to the staged key. Also the rollback. |
| `check` | Checks the config, the environment and the keys, and prints what to register with each provider. |

There is no ban command. Banning is a function you write on your own server: see [the Convex guide](convex.md#banning-a-user).

**Exit codes:** `0` done, `1` refused or failed, `2` unknown command or option. A usage error prints the reason and the usage text. A refusal prints a message that names files, variables and options, never values.

## What the key file is

`init` and the `keys` commands write to one **env file**, `.env.local` by default; `--file <file>` names another. It holds the master secret, the signing key, the public keys and a staged key. These rules protect it:

- It is written only if git confirms the file is ignored. If git cannot say so, or the file is tracked, the command refuses and changes nothing. The project must be a git repository whose ignore rules cover the file.
- It is never written through a symbolic link, and an existing key is never replaced.
- It is created with mode `0600`: read and write for its owner only. **On Windows the mode restricts nothing.** The file gets its folder's permissions, so keep the project in a folder only your account can read.
- It is replaced whole, through a temporary file in the same folder and a rename. An interrupted write can leave that temporary file behind, holding a key. Delete it.
- No command prints a secret or key value.

Name the file with `--file`, not with Node's `--env-file`. Node loads a file named by `--env-file` before `evo-auth` runs, then `evo-auth` refuses the option.

## `evo-auth init`

```
evo-auth init [--from <where>] [--file <file>]
```

- `--from <where>`: where the tarballs are. An `http` or `https` URL prefix (no user name, password, query or fragment), or a folder. The default is the current folder.
- `--file <file>`: the env file for the master secret. The default is `.env.local`.

It checks everything first, and refuses, changing nothing, when:

- `evo-auth.config.ts` or `.env.example` already exists. It never overwrites a file.
- The env file already assigns `EVO_AUTH_SECRET`. Remove that line to generate a new one.
- Git does not confirm the env file is ignored.
- `--from` is neither a URL prefix nor an existing folder.

Otherwise it writes:

- `EVO_AUTH_SECRET` to the env file: 32 random bytes as base64url.
- `evo-auth.config.ts`: a skeleton that default-exports `validateConfig({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [github()] })`. It is valid for local development. It enables GitHub, so the auth side refuses to start until the GitHub client id and secret are set. For production, set an https `publicUrl` and remove `cookies.devMode`.
- `.env.example`: every `EVO_AUTH_*` name from the config definition. The required ones are empty assignments. The optional ones (`EVO_AUTH_PROXY_SECRET`, and the variables of providers the skeleton does not enable) are commented out, so a copied template with its optional lines untouched still starts: a variable that is set but empty is refused. `EVO_AUTH_STAGED_SIGNING_KEY` is left out, because the command line writes it.

It then prints the install command:

```
npm install ./evo-auth-core-0.1.0.tgz ./evo-auth-convex-0.1.0.tgz ./evo-auth-react-0.1.0.tgz
```

With `--from https://example.com/releases/` the same command names the three URLs. Nothing is fetched. Nothing is on npm: a URL install works only if the owner has published the tarballs at that address, for example under their git remote.

## `evo-auth keys generate`

```
evo-auth keys generate [--file <file>] [--convex]
```

Makes a P-256 signing key and writes `EVO_AUTH_SIGNING_KEY` (the private key) and `EVO_AUTH_PUBLIC_KEYS` (the public set) to the env file. It refuses when the file already holds `EVO_AUTH_SIGNING_KEY`, `EVO_AUTH_PUBLIC_KEYS` or `EVO_AUTH_STAGED_SIGNING_KEY`. Use `keys rotate` to change keys.

## `evo-auth keys rotate`

```
evo-auth keys rotate [--file <file>] [--convex]
```

Stages a new key. It adds the new public key to `EVO_AUTH_PUBLIC_KEYS` and keeps the new private key as `EVO_AUTH_STAGED_SIGNING_KEY`. `EVO_AUTH_SIGNING_KEY` does not change, so signing does not move until `keys activate`. It refuses when the file holds no signing key, or the public set cannot be read.

If a kept rollback key from an earlier activation is in the file, `keys rotate` replaces it and says so, which closes that rollback window early.

## `evo-auth keys activate`

```
evo-auth keys activate <kid> [--file <file>] [--convex]
```

Switches signing to the staged key, once every verifier has the new public set. `activate` always takes a key id, and it must equal the staged key's id. A bare `keys activate` is refused, so a rollback never happens by accident.

- It shows the comparison `check` makes of the public sets and asks you to confirm before it writes.
- On Convex it is refused until `check` shows the staged key's thumbprint in the Convex environment's `EVO_AUTH_PUBLIC_KEYS`. **There is no flag to skip this and no flag for a redeploy.** On Convex cloud, where the pickup of a changed variable is unverified, push after setting the variable and before `keys activate`; see [the Convex guide](convex.md#rotating-the-signing-keys).
- It writes the staged key as `EVO_AUTH_SIGNING_KEY`, sets the retiring key's `removeAfter` to now plus the access-token lifetime, the clock-skew allowance and 300 seconds, and moves the previous `EVO_AUTH_SIGNING_KEY` value into `EVO_AUTH_STAGED_SIGNING_KEY`. It does not remove that line.
- It prints the rollback command, `evo-auth keys activate <previous kid>`, and its deadline: the retiring key's `removeAfter`, as an ISO 8601 timestamp with its offset.

### Rolling back

Run the printed command. It works until the retiring key's `removeAfter`; after that `activate` refuses that id. The next `keys` command that writes the file drops the staged line and that key's public entry, and `check` reports a staged key whose `removeAfter` has passed, or whose id is not in the public set, and tells you to remove it.

### `--convex`

With `--convex` the command also sets the changed variables on the Convex deployment through the project's own Convex command line. It needs the `convex` package installed in the project. Each value goes to `convex env set NAME` on standard input, never as an argument, and the Convex output is shown with the values replaced by `[redacted]`. The staged private key is never sent to Convex: activation and rollback set only `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS`.

If setting a variable fails, the env file is already written. The error says which variable to set by hand with `npx convex env set NAME`.

## `evo-auth check`

```
evo-auth check
```

Loads the config module and the environment, checks both against the definition, and exercises the keys the way the server does on first use. It reports every problem it finds, by name, and prints no value. It reports:

- a missing or invalid setting;
- a master secret or proxy secret that is not base64url or decodes to under 32 bytes, and a proxy secret equal to the master secret;
- a malformed signing key, or one that fails to import;
- an active key whose thumbprint is not in the public set, and public keys past their `removeAfter`;
- missing credentials for an enabled provider;
- a local public set that differs from the one at `{publicUrl}/.well-known/jwks.json` or from the Convex environment's;
- on Convex, a missing `EVO_AUTH_PROXY_SECRET` outside the development cookie mode.

It also prints:

- the callback URL to register with each provider, `{publicUrl}/{id}/callback`, with a prominent warning that wildcard redirect matching must be off on the GitHub OAuth app ([GitHub OAuth app guide](github-oauth-app.md));
- the active client-address mode (`proxy`, `connection_address` or `convex_dev_metadata`);
- whether the development cookie mode is on.

It exits `1` when anything is missing or invalid. Run it after you set the variables and push; it is the last step of the operator's order on Convex.

Loading `evo-auth.config.ts` relies on Node's built-in TypeScript type stripping.

## See also

- [Rotating secrets](rotating-secrets.md)
- [Security model](security-model.md#where-secrets-live)
- [Configuration](configuration.md)
