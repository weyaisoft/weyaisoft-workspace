// The app's server: bound to 127.0.0.1 only, serving the JSON API and the built UI. Writes come only from this
// machine's own page: a request from another site (another Host or Origin, or not JSON) is refused.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type App } from "../src/server/server.js";

let project: string;
let ui: string;
let env: NodeJS.ProcessEnv;
let app: App;

beforeEach(async () => {
  project = mkdtempSync(join(tmpdir(), "sieve-app-server-"));
  ui = join(project, "ui");
  mkdirSync(join(ui, "assets"), { recursive: true });
  writeFileSync(join(ui, "index.html"), "<!doctype html><title>Sieve</title><div id=root></div>");
  writeFileSync(join(ui, "assets", "app.js"), "console.log(1)");
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
  app = await startApp({ project, env, port: 0, uiDir: ui });
});
afterEach(async () => {
  await app.close();
  rmSync(project, { recursive: true, force: true });
});

describe("the app's server", () => {
  it("listens on 127.0.0.1 only", () => {
    const address = app.server.address() as AddressInfo;
    expect(address.address).toBe("127.0.0.1");
    expect(app.url).toBe(`http://127.0.0.1:${address.port}/`);
  });

  it("serves the UI and its files, and the page for any other path", async () => {
    expect(await (await fetch(app.url)).text()).toContain("<title>Sieve</title>");
    const js = await fetch(`${app.url}assets/app.js`);
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(await (await fetch(`${app.url}sessions`)).text()).toContain("<title>Sieve</title>");
    expect((await fetch(`${app.url}..%2f..%2fpackage.json`)).status).not.toBe(200);
  });

  it("answers every API endpoint with JSON", async () => {
    for (const path of ["overview", "buckets", "buckets?settled=1", "rules", "settings", "models", "sessions", "check"]) {
      const response = await fetch(`${app.url}api/${path}`);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-type"), path).toContain("application/json");
      await response.json();
    }
    expect((await fetch(`${app.url}api/sessions/none`)).status).toBe(404);
    expect((await fetch(`${app.url}api/nothing`)).status).toBe(404);
  });

  it("saves a setting to the repo layer, and refuses one that fails the check with its problems", async () => {
    const post = (body: object) =>
      fetch(`${app.url}api/settings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const ok = await post({ file: "settings.json", path: "record.enabled", value: false });
    expect(ok.status).toBe(200);
    expect(JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8"))).toEqual({ record: { enabled: false } });
    const bad = await post({ file: "settings.json", path: "record.enabled", value: "no" });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { problems: string[] }).problems.join("\n")).toContain("should be a boolean");
  });

  it("switches a rule by id", async () => {
    const response = await fetch(`${app.url}api/rules/edit_with_tools`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(readFileSync(join(project, ".sieve", "config", "rules.json"), "utf8")).rules).toEqual([{ id: "edit_with_tools", enabled: false }]);
  });

  it("refuses a write from another site: another Origin, another Host, or a body that isn't JSON", async () => {
    const body = JSON.stringify({ file: "settings.json", path: "record.enabled", value: false });
    const other = await fetch(`${app.url}api/settings`, { method: "POST", headers: { "content-type": "application/json", origin: "http://evil.example" }, body });
    expect(other.status).toBe(403);
    const form = await fetch(`${app.url}api/settings`, { method: "POST", headers: { "content-type": "text/plain" }, body });
    expect(form.status).toBe(415);
    const port = (app.server.address() as AddressInfo).port;
    const host = await new Promise<number>((done, fail) => {
      import("node:http").then(({ request }) => {
        const req = request({ host: "127.0.0.1", port, path: "/api/check", headers: { host: "rebound.example" } }, (res) => {
          res.resume();
          done(res.statusCode ?? 0);
        });
        req.on("error", fail);
        req.end();
      });
    });
    expect(host).toBe(403);
    expect(() => readFileSync(join(project, ".sieve", "config", "settings.json"))).toThrow();
  });

  it("says when the UI hasn't been built", async () => {
    const bare = await startApp({ project, env, port: 0, uiDir: join(project, "nowhere") });
    try {
      const response = await fetch(bare.url);
      expect(response.status).toBe(503);
      expect(await response.text()).toContain("npm run build");
    } finally {
      await bare.close();
    }
  });
});
