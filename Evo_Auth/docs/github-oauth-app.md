<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# Register a GitHub OAuth app

This page is for whoever sets up sign-in with GitHub for an EVO_AUTH app. It ends with the client id and secret in the right places.

> **Turn wildcard redirect matching off.** Register the exact callback URL below and nothing broader: no wildcard, no pattern, no list of alternatives. What GitHub does when the `redirect_uri` in a sign-in request differs from the one in the token exchange is unverified. Wildcard matching on the OAuth app is the real risk, and the only fix is to leave it off. PKCE does not close the gap, because an attacker can build an authorize request with no `code_challenge`.

## One app for each environment

How many callback URLs one GitHub OAuth app accepts is unverified here. Make a separate OAuth app for each environment: local development, staging and production. Each has its own client id, its own secret and its own callback URL.

## Steps

1. **Work out the callback URL.** It is `{publicUrl}/github/callback`: your `publicUrl` (your site's origin plus `basePath`) followed by `/github/callback`. For the example app on your own machine it is `http://localhost:3000/auth/github/callback`. For production it is something like `https://app.example.com/auth/github/callback`. `pnpm exec evo-auth check` prints it in its Deployment section, built from your config: `Register this callback URL with GitHub: <callback URL>`. Copy it as printed.
2. **Create the app on GitHub.** Open your GitHub settings, go to Developer settings, then OAuth Apps, then New OAuth App. Give it a name your users will recognise.
3. **Fill in the form.** Put your site's address in Homepage URL, for example `https://app.example.com`. Put the exact callback URL from step 1 in Authorization callback URL. Leave any option that allows more than one callback, a wildcard or a pattern turned off.
4. **Copy the client id.** GitHub shows it on the app's page.
5. **Make a client secret** on the same page and copy it at once. GitHub shows it once.
6. **Put the two values in the environment.** They are variables, never in the config file:

   | Variable | Value |
   | --- | --- |
   | `EVO_AUTH_GITHUB_CLIENT_ID` | the client id |
   | `EVO_AUTH_GITHUB_CLIENT_SECRET` | the client secret |

   Set them where the auth endpoints run. On Convex that is the deployment: `npx convex env set NAME`, with the value on standard input and not as an argument. See the [Convex guide](convex.md#variables). For a local env file, add them to `.env.local`, which must stay out of git. Both are required once the `github()` provider is enabled, and a variable that is set but empty is refused.
7. **Check.** Run `pnpm exec evo-auth check`. Its Environment section names the two variables as a problem when neither is set (`are not set, and the config enables github`), and never prints a value. A variable that is set but empty is refused.

## What the sign-in asks GitHub for

The sign-in uses the authorization code flow with a `state` value and PKCE. It requests no scope, so it reads the public profile only: the numeric id, login, name and avatar. It does not ask for the email address. The GitHub access token is thrown away after the profile is read and is never stored.

## If sign-in fails

A sign-in that cannot finish answers `oauth_failed` and the browser returns to your sign-in page with `error=oauth_failed`. Check that the callback URL on GitHub matches the one `evo-auth check` prints, character for character, and that the id and secret belong to the app for this environment. See [Troubleshooting](troubleshooting.md).
