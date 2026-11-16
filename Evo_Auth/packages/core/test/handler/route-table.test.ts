// The route table (review 21, Q18, IMP-0129): routeTable() lists exactly the paths matchPath matches, each with the route,
// methods and query matchPath gives it, and each group only while its switches are on. The release's wire snapshot reads
// routeTable(), so a path matchPath matches outside the listing would be a change no snapshot sees.
import { describe, expect, it } from "vitest";
import { validateConfig } from "../../src/config/index.js";
import { matchPath, routeTable, type EmailRoutes } from "../../src/handler/table.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const { providers } = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });
const BASE = "/auth";
const ALL_EMAIL: EmailRoutes = { code: true, link: true, password: true, signUp: true };
const NO_EMAIL: EmailRoutes = { code: false, link: false, password: false, signUp: false };

const allOn = (path: string) => matchPath(new URL(`https://app.example.com${BASE}${path}`), BASE, providers, true, true, true, true, ALL_EMAIL, true, true, true);
const allOff = (path: string) => matchPath(new URL(`https://app.example.com${BASE}${path}`), BASE, providers, false, false, false, false, NO_EMAIL, false, false, false);

const fixed = routeTable().filter((row) => !row.path.startsWith("/{provider}/"));

describe("routeTable", () => {
  it("lists each fixed path once", () => {
    expect(new Set(fixed.map((row) => row.path)).size).toBe(fixed.length);
  });

  it("lists exactly what matchPath matches with every switch on, with the same route, methods and query", () => {
    for (const row of fixed) {
      const match = allOn(row.path);
      expect(match.found, row.path).toBe(true);
      if (!match.found) continue;
      expect(match.route.name, row.path).toBe(row.name);
      expect(match.route.methods, row.path).toEqual(row.methods);
      expect(match.route.query, row.path).toBe(row.query);
    }
  });

  it("lists a group only while its switches are on: with every switch off only the paths listed always match", () => {
    for (const row of fixed) expect(allOff(row.path).found, row.path).toBe(row.listedWhen === "always");
  });

  it("lists the provider paths matchPath matches under a provider the config lists", () => {
    const rows = routeTable().filter((row) => row.path.startsWith("/{provider}/") && row.listedWhen === "a provider the config lists");
    expect(rows.map((row) => row.path).sort()).toEqual(["/{provider}/callback", "/{provider}/link", "/{provider}/start"]);
    for (const row of rows) {
      const match = allOff(row.path.replace("{provider}", "github"));
      expect(match.found, row.path).toBe(true);
      if (match.found) expect([match.route.name, match.route.methods]).toEqual([row.name, row.methods]);
    }
  });

  it("matches no path it does not list", () => {
    for (const path of ["/nope", "/me/", "/admin/everything", "/passkeys/extra", "/email/other"]) expect(allOn(path).found, path).toBe(false);
  });
});
