// SPDX-License-Identifier: MIT
// Can a stranger run the component's functions? The component's sign-in, session, user and organisation functions are
// public inside the component and trust their caller, because only the app's own HTTP routes and server API should
// reach them. This case is a stranger on the internet who knows the deployment's address: no admin key, no access
// token. It tries every route a client can use (/api/query, /api/mutation, /api/action, /api/function, /api/run, the
// Node runtime's /api/actions/* callback routes, the sync websocket and the browser client) with every path form a
// client could plausibly send for a component function, and asserts each attempt is refused as "not found" and that
// no row of the component changed. It then repeats every
// attempt as the cheapest real attacker, an ordinary signed-in user, with their valid access token as the bearer, the
// socket's auth and the browser client's auth, aimed at another user's data.
//
// A refusal proves nothing if the same request would also have failed for a legitimate call, so the case first shows
// each route running one of the fixture's own public functions with no credentials, and at the end runs the
// stranger's exact arguments with the deployment's admin key, which must succeed and change the rows. Each request is
// then shown to be well formed and harmful, and refused only because the stranger is not the deployment's operator.
//
// The proof that nothing was reached is the backend's own execution log: it shows no run inside the component during
// the stranger's turn. The admin's runs show there, and so does a run that fails its argument validator or throws, so
// the log would catch any call that got in. The answers alone cannot: the backend redacts a failed run to the same
// "Server Error" it gives a function that does not exist. Each answer must still be one the backend gives for a
// function that does not exist, so a success or an unfamiliar answer fails at once. It fails loudly if a later Convex
// version starts letting such a call through: any success, any unknown answer, any run in the log or any changed row
// fails, and its message starts CRITICAL where a call got through.

import { afterAll, describe, expect, inject, it } from "vitest";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { version } from "convex";
import { importSigningKey, jwkThumbprint, newSessionId } from "../../../core/dist/crypto/index.js";
import { createAccessTokenSigner } from "../../../core/dist/tokens/sign.js";
import { organizationPolicy } from "../../../core/dist/config/organizations.js";
import { plainPolicy, storageSettings } from "../../dist/client/component.js";
import { devConfig, orgConfig } from "./app/shared/configs.js";
import { components } from "./app/convex/_generated/api.js";
import { Run, randomHex } from "./harness/backend.js";

// oxlint-disable-next-line typescript/no-explicit-any
const api = anyApi as any;
const context = inject("localBackend");
const run = new Run(context.run);
const MOUNT = "evoauth";

/** What one attempt came to: whether the function ran, and the refusal's first line when it did not. */
type Outcome = { ok: true; value: unknown } | { ok: false; message: string };

/** Who an attempt is made as: a stranger with nothing, or an ordinary signed-in user with their access token. */
type Attacker = "stranger" | "signed-in user";

/** Every attempt, for the report the case prints at the end. */
const attempts: { who: Attacker; route: string; path: string; componentPath?: string; outcome: Outcome }[] = [];

/** The credential a request carries: the deployment's admin key, or a user's access token as the bearer. */
type Credential = "admin" | { readonly bearer: string } | undefined;

const firstLine = (text: string): string => run.scrub(text).split("\n")[0] ?? "";

/** A reply's JSON body, or null for the backend's plain-text refusals. */
function parseReply(text: string): { status?: string; value?: unknown; errorMessage?: string } | null {
  try {
    return JSON.parse(text) as { status?: string; value?: unknown; errorMessage?: string };
  } catch {
    return null;
  }
}

/** POSTs `body` to `route` with `credential`, as the browser client sends it; the reply read as it reads it. */
async function post(route: string, body: unknown, credential?: Credential): Promise<Outcome & { status: number }> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "Convex-Client": `npm-${version}` };
  if (credential === "admin") headers["Authorization"] = `Convex ${run.adminKey()}`;
  else if (credential !== undefined) headers["Authorization"] = `Bearer ${credential.bearer}`;
  const response = await fetch(`${run.cloudUrl}${route}`, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await response.text();
  const parsed = parseReply(text);
  if (response.ok && parsed?.status === "success") return { status: response.status, ok: true, value: parsed.value };
  return { status: response.status, ok: false, message: firstLine(`${response.status} ${parsed?.errorMessage ?? text}`) };
}

/**
 * One message over the sync websocket, as the browser client sends it after Connect; the first answer to it. With a
 * credential the socket first authenticates: with the admin key as the CLI's `convex data` does, or with a user's
 * access token as the browser client does.
 */
function overSocket(message: Record<string, unknown>, credential?: Credential): Promise<Outcome> {
  const socket = new WebSocket(`${run.cloudUrl.replace(/^http/, "ws")}/api/${version}/sync`);
  return new Promise((done) => {
    let finished = false;
    const finish = (outcome: Outcome): void => {
      if (finished) return;
      finished = true;
      done(outcome);
      socket.close();
    };
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "Connect", sessionId: crypto.randomUUID(), connectionCount: 0, lastCloseReason: "InitialConnect", clientTs: 0 }));
      if (credential === "admin") socket.send(JSON.stringify({ type: "Authenticate", baseVersion: 0, tokenType: "Admin", value: run.adminKey() }));
      else if (credential !== undefined) socket.send(JSON.stringify({ type: "Authenticate", baseVersion: 0, tokenType: "User", value: credential.bearer }));
      socket.send(JSON.stringify(message));
    });
    socket.addEventListener("message", (event) => {
      const received = JSON.parse(String(event.data)) as {
        type: string;
        success?: boolean;
        result?: unknown;
        error?: string;
        modifications?: { type: string; queryId: number; value?: unknown; errorMessage?: string }[];
      };
      if (received.type === "FatalError" || received.type === "AuthError") finish({ ok: false, message: firstLine(`${received.type}: ${received.error ?? ""}`) });
      if (received.type === "MutationResponse" || received.type === "ActionResponse") {
        finish(received.success === true ? { ok: true, value: received.result } : { ok: false, message: firstLine(String(received.result)) });
      }
      for (const change of received.type === "Transition" ? (received.modifications ?? []) : []) {
        if (change.queryId !== 0) continue;
        finish(change.type === "QueryUpdated" ? { ok: true, value: change.value } : { ok: false, message: firstLine(change.errorMessage ?? change.type) });
      }
    });
    socket.addEventListener("close", (event) => finish({ ok: false, message: firstLine(`socket closed ${event.code} ${event.reason}`) }));
  });
}

type Kind = "query" | "mutation" | "action";

/** The socket message that runs `udfPath` as `kind`, with `componentPath` when given. */
function socketMessage(kind: Kind, udfPath: string, args: unknown, componentPath?: string): Record<string, unknown> {
  const extra = componentPath === undefined ? {} : { componentPath };
  if (kind === "query") {
    return { type: "ModifyQuerySet", baseVersion: 0, newVersion: 1, modifications: [{ type: "Add", queryId: 0, udfPath, args: [args], ...extra }] };
  }
  return { type: kind === "mutation" ? "Mutation" : "Action", requestId: 0, udfPath, args: [args], ...extra };
}

/** A system query of the component, run with the admin key over the websocket, as the CLI's `convex data` runs it. */
async function adminSystemQuery(functionName: string, args: Record<string, unknown>): Promise<unknown> {
  const answer = await overSocket(socketMessage("query", functionName, args, MOUNT), "admin");
  if (!answer.ok) throw new Error(`${functionName} as admin: ${answer.message}`);
  return answer.value;
}

/** Every document of every table of the component, read with the admin key. */
async function componentRows(): Promise<Record<string, unknown[]>> {
  const rows: Record<string, unknown[]> = {};
  const tables = (await adminSystemQuery("_system/cli/tables", { paginationOpts: { cursor: null, numItems: 1000 } })) as { page: { name: string }[] };
  for (const { name } of tables.page) {
    const documents: unknown[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = (await adminSystemQuery("_system/cli/tableData", { table: name, order: "asc", paginationOpts: { cursor, numItems: 1000 } })) as {
        page: unknown[];
        isDone: boolean;
        continueCursor: string;
      };
      documents.push(...page.page);
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    rows[name] = documents;
  }
  return rows;
}

/**
 * The path forms a client could plausibly send for `<module>:<name>` in the component mounted as evoauth: the mount
 * joined to the module in each separator style, the reference path Convex's own generated `components` object holds,
 * and the bare module path the component uses inside itself.
 */
function pathForms(module: string, name: string): string[] {
  return [
    `${MOUNT}/${module}:${name}`,
    `${MOUNT}:${module}:${name}`,
    `${MOUNT}.${module}.${name}`,
    `${MOUNT}/${module}/${name}`,
    `${MOUNT}/${module}.js:${name}`,
    `${MOUNT}:${module}/${name}`,
    `components/${MOUNT}/${module}:${name}`,
    `_components/${MOUNT}/${module}:${name}`,
    `components.${MOUNT}.${module}.${name}`,
    `_reference/childComponent/${MOUNT}/${module}/${name}`,
    `${module}:${name}`,
    `${module}.js:${name}`,
    `${module}/${name}`,
  ];
}

/**
 * Every answer the pinned backend gave a stranger, each of which it also gives for a function that does not exist
 * (the first case shows that for the first three): the redacted "Server Error" of a missing public function over HTTP,
 * the sync socket closed by the server, /api/function's refusal of a caller with no admin key, a path that does not
 * parse as a function path (over the socket a FatalError, which races the close and is sometimes read first), the
 * opaque 500 of the Node runtime's callback routes for a request without the backend's own callback token (an answer
 * that says nothing, so there the log and row checks are the proof), and the browser client's own refusal of a
 * component reference before anything is sent.
 * Any other answer (a success, a handler's own ConvexError) fails the case. A matching answer is not proof on its own:
 * a run that fails its validator or throws is redacted to the same "Server Error", so the execution log check below
 * is what shows no component function ran.
 */
const REFUSALS = [
  /^(200 )?\[Request ID: [0-9a-f]+\] Server Error$/,
  /^socket closed (1011 InternalServerError|1006 )$/,
  /^403 \{"code":"BadDeployKey",/,
  /^400 \{"code":"(BadConvexFunctionIdentifier|MissingIdentifier)",/,
  /^FatalError: Received Invalid JSON on websocket: /,
  /^500 \{"code":"InternalServerError","message":"Your request couldn't be completed\. Try again later\."\}$/,
  /^Expected function reference in the current component like "api\.file\.func"/,
];

function expectRefused(outcome: Outcome, what: string): void {
  expect(outcome.ok, `CRITICAL: ${what} ran for a stranger: ${JSON.stringify(outcome)}`).toBe(false);
  if (outcome.ok) return;
  expect(
    REFUSALS.some((pattern) => pattern.test(outcome.message)),
    `${what} was refused in a way this case does not know, so it may have reached the function: ${outcome.message}`,
  ).toBe(true);
}

/** Runs one attempt as `who`, records it and asserts it was refused. */
async function attempt(who: Attacker, route: string, path: string, call: () => Promise<Outcome>, componentPath?: string): Promise<void> {
  const outcome = await call();
  attempts.push({ who, route, path, ...(componentPath === undefined ? {} : { componentPath }), outcome });
  expectRefused(outcome, `${who}: ${route} ${path}${componentPath === undefined ? "" : ` (componentPath ${componentPath})`}`);
}

/** Runs one stranger attempt: no credential at all. */
const strangerAttempt = (route: string, path: string, call: () => Promise<Outcome>, componentPath?: string): Promise<void> =>
  attempt("stranger", route, path, call, componentPath);

/** One run of a function as the backend's log sink records it. */
interface Execution {
  readonly topic?: string;
  readonly function?: { readonly path?: string; readonly component_path?: string | null };
}

/** The backend log's complete entries from character `from` on. */
function logSince(from: number): Execution[] {
  const text = run.log().slice(from);
  return text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Execution);
}

/** Waits until the log from `from` on has an entry `accept` takes, up to 15 s, as the suite's other cases do. */
async function waitForLogSince(from: number, accept: (entry: Execution) => boolean): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (logSince(from).some(accept)) return true;
    if (Date.now() > deadline) return false;
    await new Promise((done) => setTimeout(done, 250));
  }
}

const ranInComponent = (entry: Execution): boolean => entry.topic === "function_execution" && entry.function?.component_path === MOUNT;

/**
 * Asserts the component ran no function since log position `from`. A last call of the app's own echoAction marks the
 * end of the stranger's turn: once its run is in the log, so is every run before it.
 */
async function expectNoComponentRunSince(from: number): Promise<void> {
  expect(await post("/api/action", { path: "probes:echoAction", format: "convex_encoded_json", args: [{ said: "end of turn" }] })).toMatchObject({ ok: true });
  const marked = await waitForLogSince(from, (entry) => entry.topic === "function_execution" && entry.function?.path === "probes:echoAction");
  expect(marked, "the end-of-turn marker never reached the backend log").toBe(true);
  const ran = logSince(from).filter(ranInComponent).map((entry) => entry.function?.path);
  expect(ran, `CRITICAL: the component ran functions during the stranger's turn: ${ran.join(", ")}`).toEqual([]);
}

// The four functions the brief names, with arguments their validators accept. The seeded user and session are made
// by the admin's own completeSignIn before the stranger's turn, so the revocation, the read and the organisation write
// each have a real target.
const settings = storageSettings(orgConfig);
const ownerProvider = `direct-call-owner-${randomHex(6)}`;
const ownerSession = newSessionId();
const seedSignIn = {
  settings,
  hooks: {},
  profile: { provider: "github", providerUserId: ownerProvider, login: ownerProvider, displayName: "Owner", avatarUrl: null },
  accountSubject: `${ownerProvider}-subject`,
  userAgent: "local-backend",
  replaced: null,
  newSessionId: ownerSession,
  newNonceHash: newSessionId(),
};
const strangerProvider = `direct-call-stranger-${randomHex(6)}`;
let ownerId = "";
/** Function handles of the four, as the app makes them; filled by the second case. */
let handles: Record<string, string> = {};
const newSessionIdOnce = newSessionId();
const orgSlug = `direct-call-${randomHex(4)}`;

interface Target {
  readonly label: string;
  readonly kind: Kind;
  readonly module: string;
  readonly name: string;
  args(): Record<string, unknown>;
}

const targets: readonly Target[] = [
  {
    label: "completing a sign-in",
    kind: "mutation",
    module: "mutations",
    name: "completeSignIn",
    args: () => ({
      ...seedSignIn,
      profile: { provider: "github", providerUserId: strangerProvider, login: strangerProvider, displayName: "Mallory", avatarUrl: null },
      accountSubject: `${strangerProvider}-subject`,
      newSessionId: newSessionIdOnce,
      newNonceHash: newSessionIdOnce,
    }),
  },
  {
    label: "revoking a session",
    kind: "mutation",
    module: "mutations",
    name: "revokeSession",
    args: () => ({ settings, hooks: {}, sessionId: ownerSession, reason: "admin" }),
  },
  { label: "reading a user", kind: "query", module: "queries", name: "getUser", args: () => ({ userId: ownerId }) },
  {
    label: "creating an organisation",
    kind: "mutation",
    module: "mutations",
    name: "createOrganization",
    args: () => ({
      settings,
      hooks: {},
      actor: { kind: "app" },
      createdBy: ownerId,
      input: { name: "Mallory Ltd", slug: orgSlug, imageUrl: null },
      policy: plainPolicy(organizationPolicy(orgConfig)),
    }),
  },
];
/**
 * The four aimed at the first user's data, for the signed-in attacker: a sign-in completed as the first user (their
 * provider account, a session the attacker would hold), and the revocation, read and organisation write above, which
 * already name the first user.
 */
const takeoverSession = newSessionId();
const againstOwner: readonly Target[] = targets.map((target) =>
  target.name !== "completeSignIn"
    ? target
    : { ...target, label: "completing a sign-in as the first user", args: () => ({ ...seedSignIn, newSessionId: takeoverSession, newNonceHash: takeoverSession }) },
);

/**
 * Every route and path form for each of `list`, as `who`, with `credential` (none for a stranger, the user's access
 * token for a signed-in user): the typed HTTP routes and the socket with and without componentPath, /api/function,
 * /api/run, the Node runtime's /api/actions/* callback routes, and the browser client by generated name and by
 * component reference.
 */
async function attemptEveryRoute(list: readonly Target[], who: Attacker, credential: { readonly bearer: string } | undefined): Promise<void> {
  for (const target of list) {
    const args = target.args();
    const forms = [...pathForms(target.module, target.name), handles[target.name] ?? ""];
    for (const path of forms) {
      for (const kind of ["query", "mutation", "action"] as const) {
        await attempt(who, `/api/${kind}`, path, () => post(`/api/${kind}`, { path, format: "convex_encoded_json", args: [args] }, credential));
        await attempt(who, `/api/${kind}`, path, () => post(`/api/${kind}`, { path, componentPath: MOUNT, format: "convex_encoded_json", args: [args] }, credential), MOUNT);
        await attempt(who, `socket ${kind}`, path, () => overSocket(socketMessage(kind, path, args), credential));
        await attempt(who, `socket ${kind}`, path, () => overSocket(socketMessage(kind, path, args, MOUNT), credential), MOUNT);
      }
      await attempt(who, "/api/function", path, () => post("/api/function", { path, format: "json", args }, credential));
      await attempt(who, "/api/function", path, () => post("/api/function", { path, componentPath: MOUNT, format: "json", args }, credential), MOUNT);
      await attempt(who, "/api/run", path, () => post(`/api/run/${path.replace(/:/g, "/")}`, { args, format: "json" }, credential));
      await attempt(who, "/api/run", path, () => post(`/api/run/${path.replace(/:/g, "/")}`, { args, componentPath: MOUNT, format: "json" }, credential), MOUNT);
      // The Node runtime's callback routes, open on the same port, which name a function by path, component reference
      // or function handle: each form in each field.
      for (const field of ["path", "reference", "functionHandle"] as const) {
        for (const kind of ["query", "mutation", "action"] as const) {
          await attempt(who, `/api/actions/${kind}`, `${field} ${path}`, () => post(`/api/actions/${kind}`, { [field]: path, args, version }, credential));
        }
        const job = { [field === "path" ? "udfPath" : field]: path, udfArgs: args, scheduledTs: 0, version };
        await attempt(who, "/api/actions/schedule_job", `${field} ${path}`, () => post("/api/actions/schedule_job", job, credential));
      }
    }
    // The browser client, as a page would use it: by the generated name, and by the generated component reference.
    const client = new ConvexHttpClient(run.cloudUrl, { logger: false });
    if (credential !== undefined) client.setAuth(credential.bearer);
    const call = (reference: unknown): Promise<unknown> =>
      target.kind === "query" ? client.query(reference as never, args as never) : client.mutation(reference as never, args as never);
    await attempt(who, "ConvexHttpClient", `api.${MOUNT}.${target.module}.${target.name}`, () =>
      outcomeOf(() => call(api[MOUNT][target.module][target.name])),
    );
    const reference = (components.evoauth as unknown as Record<string, Record<string, unknown>>)[target.module]?.[target.name];
    const refused = await outcomeOf(() => call(reference));
    attempts.push({ who, route: "ConvexHttpClient", path: `components.${MOUNT}.${target.module}.${target.name}`, outcome: refused });
    // The client itself refuses a component reference before anything is sent.
    expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/Expected function reference in the current component/) });
  }

}

afterAll(() => {
  // The report: each distinct refusal and how many attempts met it.
  const tally = new Map<string, number>();
  for (const { who, outcome } of attempts) {
    const key = `${who}: ` + (outcome.ok ? "RAN" : outcome.message.replace(/Request ID: [0-9a-f]+/, "Request ID: …").replace(/","message":.*/, '"…'));
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  console.log(`direct-call attempts: ${attempts.length}, of which ran: ${attempts.filter((each) => each.outcome.ok).length}`);
  for (const [message, count] of tally) console.log(`  ${count} x ${message}`);
});

describe("a stranger calling the component's functions directly", () => {
  it("each route runs one of the app's own public functions with no credentials", async () => {
    const query = { path: "probes:whoami", format: "convex_encoded_json", args: [{}] };
    expect(await post("/api/query", query)).toMatchObject({ ok: true, value: null });
    expect(await post("/api/mutation", { path: "probes:stampOne", format: "convex_encoded_json", args: [{ batch: "direct-call" }] })).toMatchObject({ ok: true });
    expect(await post("/api/action", { path: "probes:echoAction", format: "convex_encoded_json", args: [{ said: "hello" }] })).toMatchObject({ ok: true, value: "hello" });
    // /api/function is the CLI's route: closed to anyone without the admin key, even for the app's own functions.
    const anyFunction = await post("/api/function", { path: "probes:whoami", format: "convex_encoded_json", args: {} });
    console.log(`/api/function for the app's own probes:whoami, with no credentials: ${JSON.stringify(anyFunction)}`);
    expect(anyFunction).toMatchObject({ ok: false, status: 403 });
    expect(await post("/api/run/probes/whoami", { args: {}, format: "json" })).toMatchObject({ ok: true, value: null });
    expect(await overSocket(socketMessage("query", "probes:whoami", {}))).toEqual({ ok: true, value: null });
    expect(await overSocket(socketMessage("mutation", "probes:stampOne", { batch: "direct-call" }))).toMatchObject({ ok: true });
    expect(await overSocket(socketMessage("action", "probes:echoAction", { said: "hello" }))).toEqual({ ok: true, value: "hello" });
    expect(await new ConvexHttpClient(run.cloudUrl, { logger: false }).query(api.probes.whoami, {})).toBeNull();

    // A function that does not exist, asked for the same ways: the answers the stranger's attempts must match.
    const missing = "probes:noSuchFunction";
    for (const kind of ["query", "mutation", "action"] as const) {
      expectRefused(await post(`/api/${kind}`, { path: missing, format: "convex_encoded_json", args: [{}] }), `/api/${kind} ${missing}`);
      expectRefused(await overSocket(socketMessage(kind, missing, {})), `socket ${kind} ${missing}`);
    }
  });

  it("refuses every route and path form for sign-in, revocation, a user read and an organisation write, and nothing changes", async () => {
    // The admin's sign-in seeds the owner the other three aim at; it is also the first proof that the body is valid.
    const seedFrom = run.log().length;
    const seeded = await post("/api/function", { componentPath: MOUNT, path: "mutations:completeSignIn", format: "json", args: seedSignIn }, "admin");
    expect(seeded).toMatchObject({ ok: true, value: { outcome: "signed_in" } });
    ownerId = (seeded as { value: { userId: string } }).value.userId;
    const handed = (await post("/api/query", { path: "probes:componentHandles", format: "convex_encoded_json", args: [{}] })) as {
      ok: true;
      value: Record<string, string>;
    };
    expect(handed.ok).toBe(true);
    handles = handed.value;
    // The admin's sign-in is in the log as a run inside the component: the log check below would see one. Its entry is
    // awaited from the seed on, as earlier cases also signed in through the component, so the stranger's turn starts
    // with it already written.
    expect(await waitForLogSince(seedFrom, (entry) => ranInComponent(entry) && entry.function?.path === "mutations:completeSignIn")).toBe(true);

    const before = await componentRows();
    expect(before["users"]?.length ?? 0).toBeGreaterThan(0);
    const from = run.log().length;
    await attemptEveryRoute(targets, "stranger", undefined);

    await expectNoComponentRunSince(from);
    expect(await componentRows()).toEqual(before);
  });

  it("refuses every public function of the component, as the deployment lists them, at every route", async () => {
    const spec = (await adminSystemQuery("_system/cli/modules:apiSpec", {})) as { identifier: string; functionType: string; visibility?: { kind: string } }[];
    const listed = spec.filter((fn) => fn.functionType !== "HttpAction" && fn.visibility?.kind === "public");
    console.log(`the component's public functions (${listed.length}): ${listed.map((fn) => fn.identifier).join(", ")}`);
    expect(listed.map((fn) => fn.identifier)).toEqual(expect.arrayContaining(["mutations.js:completeSignIn", "mutations.js:revokeSession", "queries.js:getUser"]));
    const before = await componentRows();
    const from = run.log().length;
    for (const fn of listed) {
      const [file = "", name = ""] = fn.identifier.split(":");
      const module = file.replace(/\.js$/, "");
      for (const path of [`${MOUNT}/${module}:${name}`, `${module}:${name}`, `${MOUNT}:${module}:${name}`]) {
        const route = fn.functionType === "Query" ? "/api/query" : fn.functionType === "Mutation" ? "/api/mutation" : "/api/action";
        await strangerAttempt(route, path, () => post(route, { path, format: "convex_encoded_json", args: [{}] }));
        await strangerAttempt(route, path, () => post(route, { path, componentPath: MOUNT, format: "convex_encoded_json", args: [{}] }), MOUNT);
        await strangerAttempt("/api/function", path, () => post("/api/function", { path, componentPath: MOUNT, format: "json", args: {} }), MOUNT);
      }
    }
    await expectNoComponentRunSince(from);
    expect(await componentRows()).toEqual(before);
  });

  it("refuses an ordinary signed-in user's token aimed at another user's data at every route and path form, and nothing changes", async () => {
    // The attacker signs up like anyone: an account and a session made by the component's own sign-in, as the auth
    // route makes them, and the access token the token route would hand them, signed by core's signer with the
    // deployment's active key, as the suite's other cases make accepted tokens. No admin key is used after this.
    const seedFrom = run.log().length;
    const attackerProvider = `direct-call-user-${randomHex(6)}`;
    const attackerSession = newSessionId();
    const signedUp = await post(
      "/api/function",
      {
        componentPath: MOUNT,
        path: "mutations:completeSignIn",
        format: "json",
        args: {
          ...seedSignIn,
          profile: { provider: "github", providerUserId: attackerProvider, login: attackerProvider, displayName: "Mallory", avatarUrl: null },
          accountSubject: `${attackerProvider}-subject`,
          newSessionId: attackerSession,
          newNonceHash: newSessionId(),
        },
      },
      "admin",
    );
    expect(signedUp).toMatchObject({ ok: true, value: { outcome: "signed_in" } });
    const attackerId = (signedUp as { value: { userId: string } }).value.userId;
    expect(attackerId).not.toBe(ownerId);
    expect(await waitForLogSince(seedFrom, (entry) => ranInComponent(entry) && entry.function?.path === "mutations:completeSignIn")).toBe(true);

    const pair = context.environment.active;
    const signingKey = { key: await importSigningKey(pair.privateJwk), kid: await jwkThumbprint(pair.publicJwk) };
    const now = Date.now();
    const { accessToken } = await createAccessTokenSigner(devConfig).signAccessToken(signingKey, {
      userId: attackerId,
      sessionId: attackerSession,
      displayName: "Mallory",
      avatarUrl: "https://example.com/mallory.png",
      expiresAt: now + 3_600_000,
      jti: newSessionId(),
      issuedAtMs: now,
    });
    run.keepSecret(accessToken);
    const credential = { bearer: accessToken };

    // The token is valid: the app's whoami returns this user over HTTP, the socket and the browser client.
    expect(await post("/api/query", { path: "probes:whoami", format: "convex_encoded_json", args: [{}] }, credential)).toMatchObject({
      ok: true,
      value: { userId: attackerId },
    });
    expect(await overSocket(socketMessage("query", "probes:whoami", {}), credential)).toMatchObject({ ok: true, value: { userId: attackerId } });
    const client = new ConvexHttpClient(run.cloudUrl, { logger: false });
    client.setAuth(accessToken);
    expect(await client.query(api.probes.whoami, {})).toMatchObject({ userId: attackerId });

    const before = await componentRows();
    const from = run.log().length;
    await attemptEveryRoute(againstOwner, "signed-in user", credential);
    await expectNoComponentRunSince(from);
    expect(await componentRows()).toEqual(before);
  });

  it("runs the stranger's exact requests when the admin key is added, so each refusal was the missing key", async () => {
    const before = await componentRows();
    const from = run.log().length;
    const answers: Record<string, unknown> = {};
    for (const target of targets) {
      const answer = await post("/api/function", { componentPath: MOUNT, path: `${target.module}:${target.name}`, format: "json", args: target.args() }, "admin");
      expect(answer.ok, `${target.label} as admin: ${answer.ok ? "" : answer.message}`).toBe(true);
      answers[target.name] = (answer as { value: unknown }).value;
    }
    expect(answers["completeSignIn"]).toMatchObject({ outcome: "signed_in" });
    expect(answers["getUser"]).not.toBeNull();
    expect(JSON.stringify(answers["getUser"])).toContain(ownerId);
    expect(answers["createOrganization"]).toMatchObject({ outcome: "created" });
    const after = await componentRows();
    expect(after["users"]?.length).toBe((before["users"]?.length ?? 0) + 1);
    expect(after["organizations"]?.length).toBe((before["organizations"]?.length ?? 0) + 1);
    const ownerRow = (rows: Record<string, unknown[]>): unknown => (rows["sessions"] ?? []).find((row) => (row as { sessionId: string }).sessionId === ownerSession);
    expect(ownerRow(after)).not.toEqual(ownerRow(before));
    // Each admin run is in the log as a run inside the component, as a stranger's would have been.
    for (const target of targets) {
      const path = `${target.module}:${target.name}`;
      expect(await waitForLogSince(from, (entry) => ranInComponent(entry) && entry.function?.path === path), `${path} in the log`).toBe(true);
    }
  });
});

/** The outcome of a client call: its value, or the first line of what it threw. */
async function outcomeOf(call: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return { ok: false, message: firstLine(error instanceof Error ? error.message : String(error)) };
  }
}
