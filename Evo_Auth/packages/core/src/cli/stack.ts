// SPDX-License-Identifier: MIT
// evo-auth init --stack (review 21 A4, Q8 and A; ARC-0165): the files each stack's starting point is made of, and the
// edits to existing files that init prints instead of making. Each stack signs in with an email address and a password
// and no provider, and its config uses devConsoleSender(), so the first sign-up needs no OAuth app and no mail account.
//
// Every secret init makes goes to .env.local. No file here holds one: each process that needs them loads .env.local with
// process.loadEnvFile in a file written here (evo-auth.server.mjs for the Evo Auth server, src/lib/evo-auth.server.ts
// for the TanStack app, server.mjs for the Next.js app), so package.json is never edited. A variable already set in the
// environment is kept. On the TanStack dev server this was checked first: Vite loads .env.local itself, and a
// process.loadEnvFile in the app's server module reaches the server code too (shown with a file Vite does not load).
//
// The app listens on port 3000, the default of both frameworks' dev servers; the Evo Auth server on 127.0.0.1:3001.

/** The stacks init --stack writes. */
export const STACKS = ["tanstack-server", "tanstack-convex", "nextjs-server"] as const;
export type Stack = (typeof STACKS)[number];

export function isStack(value: string): value is Stack {
  return (STACKS as readonly string[]).includes(value);
}

/** The env file every stack's processes load. */
export const STACK_ENV_FILE = ".env.local";
const APP_ORIGIN = "http://localhost:3000";
const SERVER_HOST = "127.0.0.1";
const SERVER_PORT = 3001;
const SERVER_ORIGIN = `http://${SERVER_HOST}:${SERVER_PORT}`;

export interface StackFile {
  /** The path from the project folder, with / between folders. */
  readonly path: string;
  readonly content: string;
}

/** An edit to a file that already exists, printed for the developer to make. */
export interface StackEdit {
  readonly file: string;
  readonly what: string;
  readonly lines: readonly string[];
}

export interface StackPlan {
  /** The files written; init refuses when any of them exists. */
  readonly files: readonly StackFile[];
  /** A file written only when it does not exist; when it does, `edit` is printed instead. */
  readonly optional: readonly { readonly file: StackFile; readonly edit: StackEdit }[];
  /** The edits to existing files, always printed. */
  readonly edits: readonly StackEdit[];
  /** The packages of the install line, after core and react. */
  readonly packages: readonly string[];
  /** Whether init sets the variables on the Convex deployment. */
  readonly convex: boolean;
  /** The commands that start it, in order. */
  readonly start: readonly string[];
}

const lines = (...text: readonly string[]): string => `${text.join("\n")}\n`;

const CONFIG_HEADER = [
  "// evo-auth configuration: one module, shared by the app and the auth side. Written by evo-auth init --stack.",
  "// Secrets never go here: they are EVO_AUTH_* variables in .env.local, which init wrote and git ignores.",
];

/** The config every stack starts from: email and password, sign-up on, the development sender, no provider. */
function configFile(): StackFile {
  return {
    path: "evo-auth.config.ts",
    content: lines(
      ...CONFIG_HEADER,
      'import { devConsoleSender, validateConfig } from "@evo-auth/core";',
      "",
      "export default validateConfig({",
      "  // The absolute URL of the auth endpoints: your site's origin followed by basePath (default /auth).",
      `  publicUrl: "${APP_ORIGIN}/auth",`,
      "  // Development cookie mode, for http on localhost only. Remove it, and use an https publicUrl, in production.",
      "  cookies: { devMode: true },",
      "  // No sign-in provider yet: people sign up and sign in with an email address and a password.",
      "  providers: [],",
      "  emailAuth: { password: true, signUp: true },",
      "  // The development sender: it sends nothing and prints each code and link in the auth side's terminal. It works",
      "  // only on this machine and only in the development cookie mode. Replace it with a function that calls your mail",
      "  // service before you deploy.",
      "  email: { sender: devConsoleSender() },",
      "});",
    ),
  };
}

/** The Evo Auth server's options file: loads .env.local, listens on the loopback address only. */
function serverOptionsFile(): StackFile {
  return {
    path: "evo-auth.server.mjs",
    content: lines(
      "// evo-auth server options: read by every evo-auth-server command (start, migrate, backup, check, users, webhooks).",
      "// Written by evo-auth init --stack. Secrets never go here: the server reads them from its environment, and this",
      "// file first loads .env.local into it when the file exists. A variable already set in the environment is kept.",
      'import { existsSync } from "node:fs";',
      'import { fileURLToPath } from "node:url";',
      "",
      'import config from "./evo-auth.config.ts";',
      "",
      'const envFile = fileURLToPath(new URL(".env.local", import.meta.url));',
      "if (existsSync(envFile)) process.loadEnvFile(envFile);",
      "",
      "export default {",
      "  // The auth configuration, shared with the app.",
      "  config,",
      "  // The SQLite file, relative to this file's folder. start creates it when it is missing.",
      '  database: { path: "./evo-auth.sqlite" },',
      "  // The loopback address only: the app relays /auth to it. There is no built-in TLS.",
      `  listen: { host: "${SERVER_HOST}", port: ${SERVER_PORT} },`,
      "};",
    ),
  };
}

const SQLITE_EDIT: StackEdit = {
  file: ".gitignore",
  what: "keep the server's database out of git",
  lines: ["evo-auth.sqlite*"],
};

// ---- TanStack Start ----

/** src/lib/evo-auth.server.ts: loads .env.local, then the proxy to the auth side and getAuth. */
function tanstackServerModule(convex: boolean): StackFile {
  const target = convex
    ? [
        "// The Convex deployment's HTTP actions origin, which `npx convex dev` writes into .env.local.",
        "const target = process.env.VITE_CONVEX_SITE_URL;",
        'if (target === undefined || target === "") throw new Error("VITE_CONVEX_SITE_URL is not set: run npx convex dev, which writes it to .env.local");',
      ]
    : ["// The Evo Auth server (evo-auth.server.mjs), on the loopback address.", `const target = "${SERVER_ORIGIN}";`];
  return {
    path: "src/lib/evo-auth.server.ts",
    content: lines(
      "// The app server's two auth objects, built once when the server first loads this module. Server only: the .server",
      "// suffix keeps it out of the browser build. Written by evo-auth init --stack.",
      "//",
      "// authProxy relays /auth/* to the auth side; clientAddress is the request's TCP peer address, never a header the",
      "// client sends. getAuth reads the session cookie of a page request and holds the public keys only.",
      'import { existsSync } from "node:fs";',
      "",
      'import { createAuthProxy, createGetAuth, fromEnv } from "@evo-auth/core";',
      'import { getRequestIP } from "@tanstack/react-start/server";',
      "",
      'import authConfig from "../../evo-auth.config";',
      "",
      "// The secrets evo-auth init wrote. A variable already set in the environment is kept.",
      'if (existsSync(".env.local")) process.loadEnvFile(".env.local");',
      "",
      ...target,
      "",
      'export const authProxy = createAuthProxy(authConfig, { target, clientAddress: () => getRequestIP() ?? "" }, fromEnv(process.env, "proxy"));',
      "",
      'export const getAuth = createGetAuth(authConfig, fromEnv(process.env, "render"));',
    ),
  };
}

const TANSTACK_AUTH_ROUTE: StackFile = {
  path: "src/routes/auth/$.ts",
  content: lines(
    "// Mounts the first-party proxy on /auth/* for every method, so the auth cookies are set on the app's own host.",
    "// Written by evo-auth init --stack.",
    'import { createFileRoute } from "@tanstack/react-router";',
    "",
    'import { authProxy } from "../../lib/evo-auth.server";',
    "",
    'export const Route = createFileRoute("/auth/$")({',
    "  server: { handlers: { ANY: ({ request }: { request: Request }) => authProxy(request, undefined) } },",
    "});",
  ),
};

const TANSTACK_MIDDLEWARE: StackFile = {
  path: "src/middleware/evo-auth.ts",
  content: lines(
    "// The request middleware: for every page request it sets the page headers, reads the auth state, sends the",
    "// handshake redirect when getAuth asks for it, and puts the state in the request context for the root loader.",
    "// Requests under /auth are left to the proxy. Written by evo-auth init --stack.",
    'import { PAGE_HEADERS } from "@evo-auth/core";',
    'import { redirect } from "@tanstack/react-router";',
    'import { createMiddleware } from "@tanstack/react-start";',
    'import { setResponseHeader } from "@tanstack/react-start/server";',
    "",
    'import authConfig from "../../evo-auth.config";',
    'import { getAuth } from "../lib/evo-auth.server";',
    "",
    "const { basePath } = authConfig;",
    "",
    "export const evoAuthMiddleware = createMiddleware().server(async ({ next, request, pathname }) => {",
    "  if (pathname === basePath || pathname.startsWith(`${basePath}/`)) return next();",
    "  for (const [name, value] of Object.entries(PAGE_HEADERS)) setResponseHeader(name, value);",
    "  const auth = await getAuth(request);",
    '  if (auth.state === "handshake") throw redirect({ href: auth.location, statusCode: auth.status });',
    "  return next({ context: { auth } });",
    "});",
  ),
};

const TANSTACK_START: StackFile = {
  path: "src/start.ts",
  content: lines(
    "// The Start entry: the request middleware every request runs through. Declaring requestMiddleware replaces Start's",
    "// default list, which holds only its CSRF check for server functions, so that check is listed again first.",
    "// Written by evo-auth init --stack.",
    'import { createCsrfMiddleware, createStart } from "@tanstack/react-start";',
    "",
    'import { evoAuthMiddleware } from "./middleware/evo-auth";',
    "",
    'const csrfMiddleware = createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" });',
    "",
    "export const startInstance = createStart(() => ({ requestMiddleware: [csrfMiddleware, evoAuthMiddleware] }));",
  ),
};

const TANSTACK_START_EDIT: StackEdit = {
  file: "src/start.ts",
  what: "add the auth middleware to the requestMiddleware list createStart returns, after any CSRF check",
  lines: ['import { evoAuthMiddleware } from "./middleware/evo-auth";', "// in createStart(() => ({ requestMiddleware: [..., evoAuthMiddleware] }))"],
};

function tanstackRoot(convex: boolean): StackFile {
  const imports = convex
    ? ['import { ConvexProviderWithEvoAuth } from "@evo-auth/react/convex";', 'import { ConvexReactClient } from "convex/react";']
    : [];
  const client = convex
    ? ["", "// One Convex client for the page. It opens no connection until it is used.", "const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);"]
    : [];
  const inner = convex ? ["      <ConvexProviderWithEvoAuth client={convex}>{children}</ConvexProviderWithEvoAuth>"] : ["      {children}"];
  return {
    path: "src/components/evo-auth-root.tsx",
    content: lines(
      "// The auth state's hand-off from the server to the browser. The root route's loader calls loadAuthState, which",
      "// returns the state the request middleware read and the browser's part of the config; EvoAuthRoot gives both to",
      "// AuthProvider and adds its stylesheet. Written by evo-auth init --stack.",
      'import { type AuthState, publicConfig } from "@evo-auth/core";',
      'import { AuthProvider } from "@evo-auth/react";',
      'import stylesheet from "@evo-auth/react/styles.css?url";',
      'import { getRouteApi } from "@tanstack/react-router";',
      'import { createServerFn } from "@tanstack/react-start";',
      ...imports,
      'import type { ReactNode } from "react";',
      "",
      'import authConfig from "../../evo-auth.config";',
      ...client,
      "",
      "/** The root loader's call: loader: () => loadAuthState(). */",
      "export const loadAuthState = createServerFn().handler(({ context }) => {",
      "  const auth = (context as { readonly auth?: Exclude<AuthState, { state: \"handshake\" }> } | undefined)?.auth;",
      '  if (auth === undefined) throw new Error("the evo-auth request middleware did not run: add evoAuthMiddleware to src/start.ts");',
      "  return { initialState: auth, publicConfig: publicConfig(authConfig) };",
      "});",
      "",
      'const rootRoute = getRouteApi("__root__");',
      "",
      "/** Wraps the page in AuthProvider with the state the root loader returned. */",
      "export function EvoAuthRoot({ children }: { readonly children: ReactNode }): ReactNode {",
      "  const { initialState, publicConfig: browserConfig } = rootRoute.useLoaderData() as Awaited<ReturnType<typeof loadAuthState>>;",
      "  return (",
      "    <AuthProvider initialState={initialState} publicConfig={browserConfig}>",
      '      <link rel="stylesheet" href={stylesheet} precedence="default" />',
      ...inner,
      "    </AuthProvider>",
      "  );",
      "}",
    ),
  };
}

const TANSTACK_SIGN_IN: StackFile = {
  path: "src/routes/sign-in.tsx",
  content: lines(
    "// The sign-in page, the config's signInUrl. redirect, when set, is where the person lands after signing in.",
    "// Written by evo-auth init --stack.",
    'import { SignIn, SignedIn, SignedOut } from "@evo-auth/react";',
    'import { Link, createFileRoute } from "@tanstack/react-router";',
    'import type { ReactNode } from "react";',
    "",
    'export const Route = createFileRoute("/sign-in")({',
    '  validateSearch: (search: Record<string, unknown>): { readonly redirect?: string } => ({ redirect: typeof search.redirect === "string" ? search.redirect : undefined }),',
    "  component: SignInPage,",
    "});",
    "",
    "function SignInPage(): ReactNode {",
    "  const { redirect } = Route.useSearch();",
    "  return (",
    "    <>",
    "      <SignedOut>",
    '        <SignIn redirect={redirect} signUpUrl={redirect === undefined ? "/sign-up" : `/sign-up?${new URLSearchParams({ redirect })}`} />',
    "      </SignedOut>",
    "      <SignedIn>",
    '        <p>You are signed in. <Link to="/">Go to the home page</Link>.</p>',
    "      </SignedIn>",
    "    </>",
    "  );",
    "}",
  ),
};

const TANSTACK_SIGN_UP: StackFile = {
  path: "src/routes/sign-up.tsx",
  content: lines(
    "// The sign-up page: an address, a password, then the code the email holds. In development the code is printed in",
    "// the auth side's terminal. Written by evo-auth init --stack.",
    'import { SignUp, SignedIn } from "@evo-auth/react";',
    'import { Link, createFileRoute } from "@tanstack/react-router";',
    'import type { ReactNode } from "react";',
    "",
    'export const Route = createFileRoute("/sign-up")({',
    '  validateSearch: (search: Record<string, unknown>): { readonly redirect?: string } => ({ redirect: typeof search.redirect === "string" ? search.redirect : undefined }),',
    "  component: SignUpPage,",
    "});",
    "",
    "function SignUpPage(): ReactNode {",
    "  const { redirect } = Route.useSearch();",
    "  return (",
    "    <>",
    "      <SignUp redirect={redirect} />",
    "      <SignedIn>",
    '        <p>You are signed in. <Link to="/">Go to the home page</Link>.</p>',
    "      </SignedIn>",
    "    </>",
    "  );",
    "}",
  ),
};

const TANSTACK_ROOT_EDITS: readonly StackEdit[] = [
  { file: "src/routes/__root.tsx", what: "import the root component and its loader", lines: ['import { EvoAuthRoot, loadAuthState } from "../components/evo-auth-root";'] },
  { file: "src/routes/__root.tsx", what: "add the loader to the options of createRootRoute", lines: ["loader: () => loadAuthState(),", "shouldReload: false,"] },
  { file: "src/routes/__root.tsx", what: "wrap what the <body> renders (its {children} or <Outlet />), before <Scripts />", lines: ["<EvoAuthRoot>{children}</EvoAuthRoot>"] },
];

// ---- Convex ----

const CONVEX_FILES: readonly StackFile[] = [
  {
    path: "convex/convex.config.ts",
    content: lines(
      "// Installs the evo-auth component; its tables live inside it. Written by evo-auth init --stack.",
      'import evoauth from "@evo-auth/convex/convex.config";',
      'import { defineApp } from "convex/server";',
      "",
      "const app = defineApp();",
      "app.use(evoauth);",
      "export default app;",
    ),
  },
  {
    path: "convex/auth.config.ts",
    content: lines(
      "// Tells Convex to accept evo-auth's access tokens. Written by evo-auth init --stack.",
      'import { authConfigProvider } from "@evo-auth/convex";',
      "",
      'import authConfig from "../evo-auth.config";',
      "",
      "export default { providers: [authConfigProvider(authConfig)] };",
    ),
  },
  {
    path: "convex/http.ts",
    content: lines(
      "// Mounts the auth endpoints under the config's basePath, with the email job of auth.ts. Written by evo-auth init --stack.",
      'import { registerRoutes } from "@evo-auth/convex";',
      'import { httpRouter } from "convex/server";',
      "",
      'import authConfig from "../evo-auth.config";',
      'import { components, internal } from "./_generated/api";',
      "",
      "const http = httpRouter();",
      "registerRoutes(http, components.evoauth, { config: authConfig, emailJob: internal.auth.emailJob });",
      "export default http;",
    ),
  },
  {
    path: "convex/auth.ts",
    content: lines(
      "// The email job: decides whether a code is sent and sends it, after the route that asked has answered.",
      "// Written by evo-auth init --stack.",
      'import { createEmailJob } from "@evo-auth/convex";',
      "",
      'import authConfig from "../evo-auth.config";',
      'import { components } from "./_generated/api";',
      "",
      "export const emailJob = createEmailJob(components.evoauth, { config: authConfig });",
    ),
  },
];

// ---- Next.js ----

function nextFiles(base: string): readonly StackFile[] {
  const up = base === "" ? "" : "../";
  return [
    {
      path: `${base}lib/auth.ts`,
      content: lines(
        "// The app server's auth object: the route handlers relay /auth/* to the Evo Auth server, and getAuth reads the",
        "// session. clientAddress is the x-forwarded-for header that server.mjs sets to the TCP peer's address on every",
        "// request, so it is never what a client sent. Written by evo-auth init --stack.",
        'import { createEvoAuth } from "@evo-auth/nextjs";',
        "",
        `import authConfig from "../${up}evo-auth.config";`,
        "",
        "export const evo = createEvoAuth(authConfig, {",
        `  target: "${SERVER_ORIGIN}",`,
        '  clientAddress: (request: Request) => request.headers.get("x-forwarded-for") ?? "",',
        "});",
      ),
    },
    {
      path: `${base}proxy.ts`,
      content: lines(
        "// The proxy file: for every page request it sets the page headers, sends a page load with an expired session",
        "// through the handshake once, and makes this response's nonce and Content-Security-Policy. The matcher must be a",
        "// literal; it leaves /auth and prefetches out. Written by evo-auth init --stack.",
        'import { evo } from "./lib/auth";',
        "",
        "export const proxy = evo.proxy;",
        "",
        "export const config = {",
        "  matcher: [",
        "    {",
        '      source: "/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)",',
        "      missing: [",
        '        { type: "header", key: "next-router-prefetch" },',
        '        { type: "header", key: "purpose", value: "prefetch" },',
        "      ],",
        "    },",
        "  ],",
        "};",
      ),
    },
    {
      path: `${base}app/auth/[...path]/route.ts`,
      content: lines(
        "// Mounts the first-party proxy on /auth/* for every method. It needs no segment config: a route handler runs on",
        "// Node and for each request by default, and cacheComponents refuses runtime and dynamic. Written by evo-auth init --stack.",
        'import { evo } from "../../../lib/auth";',
        "",
        "export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = evo.routeHandlers;",
      ),
    },
    {
      path: `${base}app/sign-in/page.tsx`,
      content: lines(
        "// The sign-in page, the config's signInUrl. Its redirect= is read inside <Suspense>, as cacheComponents asks of a",
        "// page's search params; without cacheComponents the boundary changes nothing. Written by evo-auth init --stack.",
        'import { SignIn, SignedIn, SignedOut } from "@evo-auth/nextjs/client";',
        'import Link from "next/link";',
        'import { type ReactNode, Suspense } from "react";',
        "",
        "type SearchParams = Promise<Record<string, string | string[] | undefined>>;",
        "",
        "export default function SignInPage({ searchParams }: { readonly searchParams: SearchParams }): ReactNode {",
        "  return (",
        "    <>",
        "      <SignedOut>",
        "        <Suspense>",
        "          <SignInCard searchParams={searchParams} />",
        "        </Suspense>",
        "      </SignedOut>",
        "      <SignedIn>",
        '        <p>You are signed in. <Link href="/">Go to the home page</Link>.</p>',
        "      </SignedIn>",
        "    </>",
        "  );",
        "}",
        "",
        "async function SignInCard({ searchParams }: { readonly searchParams: SearchParams }): Promise<ReactNode> {",
        "  const { redirect } = await searchParams;",
        '  const target = typeof redirect === "string" ? redirect : undefined;',
        '  return <SignIn redirect={target} signUpUrl={target === undefined ? "/sign-up" : `/sign-up?${new URLSearchParams({ redirect: target })}`} />;',
        "}",
      ),
    },
    {
      path: `${base}app/sign-up/page.tsx`,
      content: lines(
        "// The sign-up page: an address, a password, then the code the email holds, which in development is printed in",
        "// the Evo Auth server's terminal. Its redirect= is read inside <Suspense>, as on the sign-in page. Written by",
        "// evo-auth init --stack.",
        'import { SignUp, SignedIn } from "@evo-auth/nextjs/client";',
        'import Link from "next/link";',
        'import { type ReactNode, Suspense } from "react";',
        "",
        "type SearchParams = Promise<Record<string, string | string[] | undefined>>;",
        "",
        "export default function SignUpPage({ searchParams }: { readonly searchParams: SearchParams }): ReactNode {",
        "  return (",
        "    <>",
        "      <Suspense>",
        "        <SignUpCard searchParams={searchParams} />",
        "      </Suspense>",
        "      <SignedIn>",
        '        <p>You are signed in. <Link href="/">Go to the home page</Link>.</p>',
        "      </SignedIn>",
        "    </>",
        "  );",
        "}",
        "",
        "async function SignUpCard({ searchParams }: { readonly searchParams: SearchParams }): Promise<ReactNode> {",
        "  const { redirect } = await searchParams;",
        '  return <SignUp redirect={typeof redirect === "string" ? redirect : undefined} />;',
        "}",
      ),
    },
    {
      path: "server.mjs",
      content: lines(
        "// The app's server: Next.js behind a Node server that sets x-forwarded-for to the TCP peer's address on every",
        "// request before Next.js sees it, so the auth endpoints rate-limit by an address no client can choose. Run",
        "// `node server.mjs --dev` in development and `node server.mjs` after `next build`. Written by evo-auth init --stack.",
        'import { existsSync } from "node:fs";',
        'import { createServer } from "node:http";',
        "",
        "// The secrets evo-auth init wrote. A variable already set in the environment is kept.",
        'if (existsSync(".env.local")) process.loadEnvFile(".env.local");',
        "",
        'const dev = process.argv.includes("--dev");',
        'process.env.NODE_ENV ??= dev ? "development" : "production";',
        'const { default: next } = await import("next");',
        "",
        "const port = Number(process.env.PORT ?? 3000);",
        'const app = next({ dev, hostname: "localhost", port });',
        "await app.prepare();",
        "const handle = app.getRequestHandler();",
        "createServer((req, res) => {",
        '  req.headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";',
        "  return handle(req, res);",
        '}).listen(port, "127.0.0.1", () => console.log(`App listening on http://localhost:${port}`));',
      ),
    },
  ];
}

function nextLayoutEdits(base: string): readonly StackEdit[] {
  const file = `${base}app/layout.tsx`;
  const toRoot = base === "" ? "../" : "../../";
  return [
    {
      file,
      what: "import the stylesheet, the provider and the auth object",
      lines: [
        'import "@evo-auth/react/styles.css";',
        'import { publicConfig } from "@evo-auth/core";',
        'import { AuthProvider } from "@evo-auth/nextjs/client";',
        `import authConfig from "${toRoot}evo-auth.config";`,
        'import { evo } from "../lib/auth";',
      ],
    },
    {
      file,
      what: "if next.config turns on cacheComponents (create-next-app does), add this line below the imports, since the layout reads the session for every request",
      lines: ["export const instant = false;"],
    },
    { file, what: "make RootLayout async and read the session first in its body", lines: ["const auth = await evo.getAuth();"] },
    { file, what: "wrap what the <body> renders", lines: ["<AuthProvider initialState={auth} publicConfig={publicConfig(authConfig)}>{children}</AuthProvider>"] },
  ];
}

/** What init --stack writes and prints for `stack`. `srcApp` is whether a Next.js project keeps its app folder in src/. */
export function stackPlan(stack: Stack, srcApp = false): StackPlan {
  const config = configFile();
  if (stack === "nextjs-server") {
    const base = srcApp ? "src/" : "";
    return {
      files: [config, serverOptionsFile(), ...nextFiles(base)],
      optional: [],
      edits: [...nextLayoutEdits(base), SQLITE_EDIT],
      packages: ["server", "nextjs"],
      convex: false,
      start: ["pnpm exec evo-auth-server start", "node server.mjs --dev"],
    };
  }
  const convex = stack === "tanstack-convex";
  const app = [tanstackServerModule(convex), TANSTACK_AUTH_ROUTE, TANSTACK_MIDDLEWARE, tanstackRoot(convex), TANSTACK_SIGN_IN, TANSTACK_SIGN_UP];
  return {
    files: convex ? [config, ...CONVEX_FILES, ...app] : [config, serverOptionsFile(), ...app],
    optional: [{ file: TANSTACK_START, edit: TANSTACK_START_EDIT }],
    edits: convex ? TANSTACK_ROOT_EDITS : [...TANSTACK_ROOT_EDITS, SQLITE_EDIT],
    packages: [convex ? "convex" : "server"],
    convex,
    start: convex ? ["npx convex dev", "pnpm dev"] : ["pnpm exec evo-auth-server start", "pnpm dev"],
  };
}
