---
layout: page
sidebar: false
title: Evo Auth
titleTemplate: Guides and reference
---

<div class="evo-home">

<header>
<h1>Evo Auth</h1>
<p class="evo-lede">A self-hosted sign-in system for web apps. It signs people in, keeps them signed in with first-party cookies, and issues short-lived signed tokens that your backend accepts as proof of who they are.</p>
</header>

<h2>Start with where your auth runs</h2>

<div class="evo-stacks">

- [<span class="evo-tile">C</span><strong>On Convex</strong><span>Install the component, mount the routes, set the variables and rotate the signing keys.</span>](./convex.md)
- [<span class="evo-tile">S</span><strong>On its own server</strong><span>One Node process and one SQLite file: install, options, a proxy in front, webhooks and backups.</span>](./server.md)
- [<span class="evo-tile">T</span><strong>TanStack Start</strong><span>The app side: the proxy route, middleware, the nonce and the content security policy.</span>](./tanstack-start.md)
- [<span class="evo-tile">H</span><strong>Another runtime</strong><span>Mount the handler on Hono, Bun, Deno or Node with your own storage.</span>](./handler-mounts.md)

</div>

<h2>Every guide</h2>

<div class="evo-index">

<section>
<h3>Start</h3>

- [<strong>Supported versions</strong><span>What the project has been tested on, and only that.</span>](./supported-versions.md)
- [<strong>Register a GitHub OAuth app</strong><span>Create the app and put its credentials where they belong.</span>](./github-oauth-app.md)

<h3>Guides by stack</h3>

- [<strong>TanStack Start</strong><span>The proxy route, middleware, the nonce and the content security policy.</span>](./tanstack-start.md)
- [<strong>Convex</strong><span>Install the component, mount the routes, set the variables.</span>](./convex.md)
- [<strong>Standalone server</strong><span>Evo Auth on one Node process and one SQLite file.</span>](./server.md)
- [<strong>React components and hooks</strong><span>The provider, hooks, components, their look and their text.</span>](./react.md)
- [<strong>The proxy and the client address</strong><span>What the proxy forwards, and the client address on each host.</span>](./proxy-and-client-address.md)
- [<strong>Handler mounts</strong><span>Hono, Bun, Deno or Node with your own storage.</span>](./handler-mounts.md)

</section>

<section>
<h3>Features</h3>

- [<strong>Sign-in providers</strong><span>The twelve named providers, and writing one of your own.</span>](./providers.md)
- [<strong>Email and password</strong><span>The password rules, how a password is stored, reset and change.</span>](./email-password.md)
- [<strong>Email codes and links</strong><span>The email Evo Auth writes, and signing in by an emailed code or link.</span>](./email.md)
- [<strong>Passkeys</strong><span>Sign in with a fingerprint, face or screen lock, and sign up with one.</span>](./passkeys.md)
- [<strong>Two-step sign-in</strong><span>An authenticator code, a backup code or a passkey after the first proof.</span>](./second-factor.md)
- [<strong>Organisations</strong><span>Groups of your users with roles: hooks, components and the admin page.</span>](./organizations.md)
- [<strong>Shared sign-in server</strong><span>One deployment that your other apps sign in through.</span>](./hub.md)

</section>

<section>
<h3>Operating</h3>

- [<strong>Rotating secrets</strong><span>Replace the secret, the proxy secret, the password pepper or the second-factor key.</span>](./rotating-secrets.md)
- [<strong>Upgrading</strong><span>How versions change, and what a change to the tables does to your data.</span>](./upgrading.md)
- [<strong>Troubleshooting</strong><span>Symptoms, causes and fixes, and the console lines that are normal.</span>](./troubleshooting.md)
- [<strong>Security model</strong><span>The cookies, how rotation works, and the limits of the design.</span>](./security-model.md)

<h3>Reference</h3>

- [<strong>Configuration</strong><span>How the config is made and shared, the routes, and the rules the tables leave out.</span>](./configuration.md)
- [<strong>Configuration reference</strong><span>Every setting and variable, generated from the code.</span>](./reference/configuration.md)
- [<strong>Error codes</strong><span>Every reason code a refusal carries, and what to do about it.</span>](./reference/errors.md)
- [<strong>Command line</strong><span>init, keys generate, keys rotate, keys activate and check.</span>](./command-line.md)
- [<strong>Server API and hooks</strong><span>Read, list, ban and delete users from server code, and the hooks.</span>](./server-api.md)
- [<strong>Changelog</strong><span>What changed in each version, with the steps to upgrade.</span>](./changelog.md)

</section>

</div>

</div>
