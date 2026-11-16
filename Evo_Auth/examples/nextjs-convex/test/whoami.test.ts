// SPDX-License-Identifier: MIT
// @vitest-environment edge-runtime
// TST-0237: the Convex query the protected page runs, whoami, which reads the identity of the access token the browser's
// client sends. It runs under convex-test with the example's own schema, functions and shared config: signed out it
// answers null; the identity of a token this deployment issued (its issuer is the config's publicUrl, with the sid and
// name claims the auth routes put in every token) answers the viewer's user id, session id and name; another issuer's
// identity answers null, whatever it carries. convex-test hands the identity through as a case gives it, so each case
// gives the fields the real backend gives.

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { authConfig } from "../shared/auth-config";

const modules = import.meta.glob("../convex/**/*.ts");

/** The identity of a token this deployment's auth routes issued. */
const OWN = { subject: "user_viewer_1", issuer: authConfig.publicUrl, name: "Ada Lovelace", sid: "session_1", v: 1 } as const;

describe("the whoami query", () => {
  it("answers null when the request carries no identity", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.whoami.whoami, {})).toBeNull();
  });

  it("answers the viewer's user id, session id and name for a token this deployment issued", async () => {
    const t = convexTest(schema, modules).withIdentity({ ...OWN });
    expect(await t.query(api.whoami.whoami, {})).toMatchObject({ userId: OWN.subject, sessionId: OWN.sid, name: OWN.name });
  });

  it("answers null for another issuer's identity, even one that carries a subject, a sid and a name", async () => {
    const t = convexTest(schema, modules).withIdentity({ ...OWN, issuer: "https://issuer.other-provider.example" });
    expect(await t.query(api.whoami.whoami, {})).toBeNull();
  });
});
