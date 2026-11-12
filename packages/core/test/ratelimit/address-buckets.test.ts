// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0045 ARC-0011 ARC-0012 TST-0007 TST-0028 IMP-0012 REQ-0035
// The storage half of TST-0028 (moved to IMP-0012 by lead ruling): addresses in one IPv6 /64, resolved by
// resolveClientAddress with a test key, count into one callback_refusal row and an address outside it into another;
// after the hits no table holds the raw address text in any spelling that was fed in. The master secret is generated
// here; no real secret is used.

import { describe, expect, it } from "vitest";
import { resolveClientAddress } from "../../src/address/index.js";
import { validateConfig } from "../../src/config/index.js";
import { deriveClientAddressKey, randomBytes } from "../../src/crypto/index.js";
import { checkAddressBuckets, countRefusal } from "../../src/ratelimit/index.js";
import { TABLE_NAMES } from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";

const fn = () => undefined;
const rateLimits = validateConfig({
  publicUrl: "https://app.example.com/auth",
  providers: [{ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn }],
  rateLimits: { callback_refusal: { limit: 5, windowSeconds: 600 } },
}).rateLimits;
const key = await deriveClientAddressKey(randomBytes(32));

async function hashOf(address: string): Promise<string> {
  const result = await resolveClientAddress(new Request("https://app.example.com/auth/callback"), {
    key,
    proxySecret: null,
    connectionAddress: { source: "connection", address },
    devMode: false,
  });
  if (!result.ok) throw new Error("test setup: the address did not resolve");
  return result.addressHash;
}

/** Spellings of addresses in one /64 (2001:db8:abcd:12::/64), one address in several spellings, and one outside it. */
const INSIDE = ["2001:db8:abcd:12::1", "2001:DB8:ABCD:12:0:0:0:1", "2001:0db8:abcd:0012:0000:0000:0000:0001", "2001:db8:abcd:12:ffff:ffff:ffff:ffff", "2001:db8:abcd:12:1:2:3:4"];
const OUTSIDE = ["2001:db8:abcd:13::1"];
const IPV4 = ["203.0.113.7", "::ffff:203.0.113.7"];

describe("callback_refusal buckets by client address", () => {
  it("counts addresses in one /64 into one row and an address outside it into another", async () => {
    const adapter = createMemoryAdapter({ clock: createMemoryClock() });
    const inside = await Promise.all(INSIDE.map(hashOf));
    const outside = await hashOf(OUTSIDE[0]!);
    expect(new Set(inside).size).toBe(1);
    expect(outside).not.toBe(inside[0]);

    for (const address of INSIDE) await countRefusal(adapter, "callback_refusal", await hashOf(address), rateLimits);
    await countRefusal(adapter, "callback_refusal", outside, rateLimits);

    const rows = adapter.dump("rateLimits");
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.key === `callback_refusal:${inside[0]}`)?.count).toBe(INSIDE.length);
    expect(rows.find((row) => row.key === `callback_refusal:${outside}`)?.count).toBe(1);
  });

  it("trips the /64's shared bucket for a new address in it and leaves the outside address alone", async () => {
    const adapter = createMemoryAdapter({ clock: createMemoryClock() });
    for (let n = 0; n < 5; n += 1) await countRefusal(adapter, "callback_refusal", await hashOf("2001:db8:abcd:12::1"), rateLimits);
    const sibling = await hashOf("2001:db8:abcd:12:9:9:9:9");
    expect((await checkAddressBuckets(adapter, ["callback_refusal"], sibling, rateLimits)).outcome).toBe("rate_limited");
    expect((await countRefusal(adapter, "callback_refusal", sibling, rateLimits)).outcome).toBe("rate_limited");
    expect((await checkAddressBuckets(adapter, ["callback_refusal"], await hashOf(OUTSIDE[0]!), rateLimits)).outcome).toBe("allowed");
  });

  it("leaves no table holding the raw address in any spelling that was fed in", async () => {
    const adapter = createMemoryAdapter({ clock: createMemoryClock() });
    const fed = [...INSIDE, ...OUTSIDE, ...IPV4];
    for (const address of fed) {
      const hash = await hashOf(address);
      await countRefusal(adapter, "callback_refusal", hash, rateLimits);
      await countRefusal(adapter, "redirect_fallback", hash, rateLimits);
      await countRefusal(adapter, "self_read", hash, rateLimits);
    }
    await adapter.hitRateLimit("redirect_fallback_site:all", 100, 600);
    const stored = TABLE_NAMES.map((table) => JSON.stringify(adapter.dump(table))).join("\n").toLowerCase();
    expect(stored).toContain("callback_refusal:");
    const spellings = new Set<string>();
    // Only texts with a "." or ":" in them: a base64url hash has neither, so a match cannot be chance.
    for (const address of fed) spellings.add(address.toLowerCase());
    spellings.add("203.0.113");
    spellings.add("2001:db8");
    spellings.add("::ffff:");
    for (const spelling of spellings) expect(stored, spelling).not.toContain(spelling);
  });
});
