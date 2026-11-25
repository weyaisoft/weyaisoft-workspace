/**
 * The app's local server (`sieve app`): bound to 127.0.0.1 only, it serves the built UI and a JSON API over the
 * project's Sieve files (api.ts reads, write.ts writes the repo layer). Plain node:http, no framework.
 *
 * Only this machine's own page may use it: a request whose Host isn't 127.0.0.1 or localhost (a site rebinding its
 * name to this address) is refused, and so is a write from another Origin or whose body isn't JSON (which a page on
 * another site can't send without the browser asking first, and this server never says yes).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { getBuckets, getCheck, getModels, getOverview, getRules, getSession, getSessions, getSettings } from "./api.js";
import { getExtensions, setExtensionEnabled } from "./extensions.js";
import { getSkills, setSkillAllowed } from "./skills.js";
import { setRuleEnabled, setValue } from "./write.js";

/** The built UI: packages/app/dist/ui, from this file in src/server or dist/server alike. */
export const UI_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "ui");
export const HOST = "127.0.0.1";

export interface AppOptions {
  project: string;
  env: NodeJS.ProcessEnv;
  port: number;
  uiDir?: string;
}

export interface App {
  server: Server;
  url: string;
  close: () => Promise<void>;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(body);
}

const json = (res: ServerResponse, status: number, value: unknown) => send(res, status, JSON.stringify(value), "application/json; charset=utf-8");

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", fail);
    req.on("end", () => {
      try {
        done(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        fail(new HttpError(400, "the body is not valid JSON"));
      }
    });
  });
}

function allowedHost(req: IncomingMessage, port: number): boolean {
  const host = (req.headers.host ?? "").toLowerCase();
  return host === `${HOST}:${port}` || host === `localhost:${port}`;
}

function sameOrigin(req: IncomingMessage, port: number): boolean {
  const origin = req.headers.origin;
  return origin === undefined || origin === `http://${HOST}:${port}` || origin === `http://localhost:${port}`;
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL, options: AppOptions, port: number): Promise<void> {
  const { project, env } = options;
  const route = url.pathname.replace(/^\/api\//, "");
  if (req.method === "GET") {
    if (route === "overview") return json(res, 200, getOverview(project, env));
    if (route === "buckets") return json(res, 200, getBuckets(project, env, url.searchParams.get("settled") === "1"));
    if (route === "rules") return json(res, 200, getRules(project, env));
    if (route === "settings") return json(res, 200, getSettings(project, env));
    if (route === "models") return json(res, 200, getModels(project, env));
    if (route === "sessions") return json(res, 200, getSessions(project, env));
    if (route === "check") return json(res, 200, getCheck(project, env));
    if (route === "skills") return json(res, 200, getSkills(project, env));
    if (route === "extensions") return json(res, 200, await getExtensions(project, env));
    const session = /^sessions\/([^/]+)$/.exec(route);
    if (session) {
      const found = getSession(project, env, decodeURIComponent(session[1]!));
      return found ? json(res, 200, found) : json(res, 404, { error: "no such session" });
    }
    throw new HttpError(404, "no such endpoint");
  }
  if (req.method !== "POST") throw new HttpError(405, "only GET and POST");
  if (!sameOrigin(req, port)) throw new HttpError(403, "writes come only from this app's own page");
  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) throw new HttpError(415, "send JSON");
  const body = (await readBody(req)) as Record<string, unknown>;
  if (route === "settings") {
    const { file, path, value, remove } = body;
    if (typeof file !== "string" || typeof path !== "string") throw new HttpError(400, "give file and path");
    if (!remove && !("value" in body)) throw new HttpError(400, "give a value, or remove: true");
    let result;
    try {
      result = setValue(project, env, file, path, remove ? undefined : value);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    return json(res, result.saved ? 200 : 422, result);
  }
  const rule = /^rules\/([^/]+)$/.exec(route);
  if (rule) {
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "give enabled: true or false");
    const result = setRuleEnabled(project, env, decodeURIComponent(rule[1]!), body.enabled);
    return json(res, result.saved ? 200 : 422, result);
  }
  const skill = /^skills\/([^/]+)$/.exec(route);
  if (skill) {
    if (typeof body.allowed !== "boolean") throw new HttpError(400, "give allowed: true or false");
    const result = setSkillAllowed(project, env, decodeURIComponent(skill[1]!), body.allowed);
    return json(res, result.saved ? 200 : 422, result);
  }
  const extension = /^extensions\/([^/]+)$/.exec(route);
  if (extension) {
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "give enabled: true or false");
    const result = setExtensionEnabled(project, env, decodeURIComponent(extension[1]!), body.enabled);
    return json(res, result.saved ? 200 : 422, result);
  }
  throw new HttpError(404, "no such endpoint");
}

function page(res: ServerResponse, url: URL, uiDir: string): void {
  const index = join(uiDir, "index.html");
  if (!existsSync(index)) {
    return send(res, 503, "Sieve's app isn't built yet: run npm run build in Sieve_Core, then start it again.", "text/plain; charset=utf-8");
  }
  let path: string;
  try {
    path = resolve(uiDir, `.${decodeURIComponent(url.pathname)}`);
  } catch {
    throw new HttpError(400, "bad path");
  }
  if (path !== uiDir && !path.startsWith(uiDir + sep)) throw new HttpError(404, "not found");
  const file = existsSync(path) && statSync(path).isFile() ? path : extname(url.pathname) ? null : index;
  if (!file) throw new HttpError(404, "not found");
  send(res, 200, readFileSync(file), TYPES[extname(file)] ?? "application/octet-stream");
}

export function startApp(options: AppOptions): Promise<App> {
  const uiDir = resolve(options.uiDir ?? UI_DIR);
  let port = options.port;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${HOST}:${port}`);
    const handle = async () => {
      if (!allowedHost(req, port)) throw new HttpError(403, "this app answers only at 127.0.0.1 or localhost");
      if (url.pathname.startsWith("/api/")) return api(req, res, url, options, port);
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "only GET");
      return page(res, url, uiDir);
    };
    handle().catch((error: Error) => {
      const status = error instanceof HttpError ? error.status : 500;
      if (url.pathname.startsWith("/api/")) json(res, status, { error: error.message });
      else send(res, status, error.message, "text/plain; charset=utf-8");
    });
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(options.port, HOST, () => {
      server.off("error", fail);
      port = (server.address() as AddressInfo).port;
      done({
        server,
        url: `http://${HOST}:${port}/`,
        close: () => new Promise<void>((closed) => {
          server.closeAllConnections();
          server.close(() => closed());
        }),
      });
    });
  });
}
