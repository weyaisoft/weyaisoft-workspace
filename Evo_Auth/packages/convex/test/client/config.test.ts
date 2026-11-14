// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049 TST-0067
// The four entry points of @evo-auth/convex and the config they take: registerRoutes, createAuthApi,
// authConfigProvider and getEvoIdentity each refuse, with the same message and no value, a hand-written object holding
// every setting, a frozen copy of a validated config and null, and each accepts the object validateConfig returned.

import { httpRouter } from "convex/server";
import { describe, expect, it } from "vitest";
import type { AuthConfig } from "@evo-auth/core";
import { authConfigProvider, createAuthApi, getEvoIdentity, registerRoutes } from "../../src/client/index.js";
import { CONFIG_REFUSED } from "../../src/client/validated.js";
import { components } from "./app/_generated/api.js";
import { createWorld, type World } from "./support.js";

/** The three refused configs: a hand-written object with every setting, a frozen copy, and null. */
function refusedConfigs(config: AuthConfig): unknown[] {
  const handWritten = { ...JSON.parse(JSON.stringify({ ...config, providers: [] })), providers: config.providers };
  expect(Object.keys(handWritten).sort()).toEqual(Object.keys(config).sort());
  return [handWritten, Object.freeze({ ...config }), null];
}

const noIdentity = { auth: { getUserIdentity: () => Promise.resolve(null) } };

describe("the config each entry point takes", () => {
  it("names no value in the refusal", () => {
    expect(CONFIG_REFUSED).toBe("@evo-auth/convex: config must be the object validateConfig returned");
  });

  it("registerRoutes refuses each unvalidated config with the one message, registering nothing, and accepts a validated one", async () => {
    const world: World = await createWorld();
    for (const config of refusedConfigs(world.config)) {
      const router = httpRouter();
      expect(() => registerRoutes(router, components.evoauth, { config } as never)).toThrow(new TypeError(CONFIG_REFUSED));
      expect(router.getRoutes()).toEqual([]);
    }
    const router = httpRouter();
    registerRoutes(router, components.evoauth, { config: world.config });
    expect(router.getRoutes()).toHaveLength(6);
  });

  it("createAuthApi refuses each unvalidated config with the one message, and accepts a validated one", async () => {
    const world = await createWorld();
    for (const config of refusedConfigs(world.config)) {
      expect(() => createAuthApi(components.evoauth, { config } as never)).toThrow(new TypeError(CONFIG_REFUSED));
    }
    expect(typeof createAuthApi(components.evoauth, { config: world.config })).toBe("function");
  });

  it("authConfigProvider refuses each unvalidated config with the one message, and accepts a validated one", async () => {
    const world = await createWorld();
    for (const config of refusedConfigs(world.config)) {
      expect(() => authConfigProvider(config as never)).toThrow(new TypeError(CONFIG_REFUSED));
    }
    expect(authConfigProvider(world.config).issuer).toBe(world.config.publicUrl);
  });

  it("getEvoIdentity refuses each unvalidated config with the one message, and accepts a validated one", async () => {
    const world = await createWorld();
    for (const config of refusedConfigs(world.config)) {
      await expect(getEvoIdentity(noIdentity, config as never)).rejects.toThrow(new TypeError(CONFIG_REFUSED));
    }
    expect(await getEvoIdentity(noIdentity, world.config)).toBeNull();
  });
});
