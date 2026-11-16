// TST-0227, the Convex part: the app's createSecondFactorReseal action on a convex-test deployment with the component
// installed, run as an operator runs it. Its counts, its next paging when it nears its time budget and the rerun with
// { after: next } until next is null, sealing only in the action (the component query and mutation receive and return
// sealed text only, and the row keeps exactly the texts the action sent), and the refusal without
// EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS, naming it. Keys are obviously fake fixed bytes made here; no assertion message
// holds a key or a sealed value.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecondFactorReseal } from "../../src/client/index.js";
import { SECOND_FACTOR_RESEAL_BUDGET_MS, SECOND_FACTOR_RESEAL_PAGE_SIZE } from "../../src/client/http-actions.js";
import { internal } from "../client/app/_generated/api.js";
import { control } from "../client/control.js";
import { componentRows, createWorld, useEnv, type Any, type World } from "../client/support.js";
import { aesKey, allUnder, keyText, sealCode, sealSecret, TEN_CODES } from "./sealing.js";

const CURRENT = keyText(0x5f);
const PREVIOUS = keyText(0x61);
const THIRD = keyText(0x77);
const SEALED = /^[A-Za-z0-9_-]+$/;

afterEach(() => {
  vi.restoreAllMocks();
});

const reseal = (world: World, args: Record<string, unknown> = {}): Promise<Any> => world.t.action(internal["reseal"]?.["secondFactorReseal"] as never, args);

async function world(options: { readonly withPrevious?: boolean } = {}): Promise<World> {
  const made = await createWorld({ config: { secondFactor: { enabled: true } } });
  useEnv({ ...made.env.values, EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: options.withPrevious === false ? undefined : PREVIOUS });
  return made;
}

/** The values of a row: the secret under one key, the ten codes under another. */
async function values(secretKey: string, codeKey: string = secretKey): Promise<{ secretSealed: string; backupCodeHashes: string[] }> {
  const forCodes = await aesKey(codeKey);
  const backupCodeHashes: string[] = [];
  for (const code of TEN_CODES) backupCodeHashes.push(await sealCode(forCodes, code));
  return { secretSealed: await sealSecret(await aesKey(secretKey)), backupCodeHashes };
}

/** Inserts `count` users with a confirmed second factor holding `texts`, in one component mutation; their ids. */
async function seed(target: World, count: number, texts: { secretSealed: string; backupCodeHashes: string[] }): Promise<string[]> {
  return target.t.runInComponent("evoauth", async (ctx: Any) => {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const now = Date.now();
      const userId = await ctx.db.insert("users", { displayName: "Someone", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
      await ctx.db.insert("secondFactors", { userId, kind: "totp", ...texts, lastUsedStep: 1, confirmedAt: now, createdAt: now });
      ids.push(userId);
    }
    return ids;
  });
}

async function rowOf(target: World, userId: string): Promise<Record<string, Any>> {
  const row = (await componentRows(target, "secondFactors")).find((each) => each["userId"] === userId);
  if (row === undefined) throw new Error("test: no row");
  return row;
}

describe("TST-0227: createSecondFactorReseal on Convex", () => {
  it("stops near its time budget with next, and a rerun with { after: next } finishes with the same counts and next null", { timeout: 120_000 }, async () => {
    const target = await world();
    const page = await seed(target, SECOND_FACTOR_RESEAL_PAGE_SIZE, await values(PREVIOUS));
    const [later] = await seed(target, 1, await values(PREVIOUS));
    const [current] = await seed(target, 1, await values(CURRENT));
    const [lost] = await seed(target, 1, await values(PREVIOUS, THIRD));
    // The budget is 200 s (review 20 section 14 M2): under the 300 s at which npx convex run stops waiting, less a page.
    expect(SECOND_FACTOR_RESEAL_BUDGET_MS).toBe(200_000);
    // The clock reaches the budget exactly once the first page has been read, as a slow deployment's would: no new page.
    const realNow = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + (control.resealCalls.some((call) => call.kind === "query") ? SECOND_FACTOR_RESEAL_BUDGET_MS : 0));

    const first = await reseal(target);
    expect([first.resealed, first.stillPrevious, first.neither, first.oldFormat, typeof first.next]).toEqual([SECOND_FACTOR_RESEAL_PAGE_SIZE, 0, [], [], "string"]);
    expect(control.resealCalls.filter((call) => call.kind === "query")).toHaveLength(1);
    expect(await allUnder(await aesKey(PREVIOUS), await rowOf(target, later as string))).toBe(true);

    const second = await reseal(target, { after: first.next });
    expect(second).toEqual({ resealed: 1, stillPrevious: 0, neither: [lost], oldFormat: [], next: null });
    const currentKey = await aesKey(CURRENT);
    for (const userId of [page[0], page.at(-1), later, current]) expect(await allUnder(currentKey, await rowOf(target, userId as string))).toBe(true);

    // Run again from the start: nothing left to move, and the row under a third key is still listed.
    expect(await reseal(target)).toEqual({ resealed: 0, stillPrevious: 0, neither: [lost], oldFormat: [], next: null });
  });

  it("seals only in the action: the component query and mutation get and give sealed text only, and the row keeps the texts the action sent", async () => {
    const target = await world();
    const [userId] = await seed(target, 1, await values(PREVIOUS));
    const before = await rowOf(target, userId as string);
    expect(await reseal(target)).toEqual({ resealed: 1, stillPrevious: 0, neither: [], oldFormat: [], next: null });

    const queries = control.resealCalls.filter((call) => call.kind === "query");
    const mutations = control.resealCalls.filter((call) => call.kind === "mutation");
    expect(queries.map((call) => Object.keys(call.args).sort())).toEqual([["after", "limit"]]);
    expect(mutations).toHaveLength(1);
    const [sent] = mutations;
    expect(Object.keys(sent?.args ?? {}).sort()).toEqual(["expected", "hooks", "kind", "next", "settings", "userId"]);
    const expected = sent?.args["expected"] as Any;
    const next = sent?.args["next"] as Any;
    expect(expected).toEqual({ secretSealed: before["secretSealed"], pendingSecretSealed: null, backupCodeHashes: before["backupCodeHashes"] });
    for (const text of [next.secretSealed, ...next.backupCodeHashes]) expect(SEALED.test(text)).toBe(true);
    expect(next.backupCodeHashes.every((code: string) => code.length === 95)).toBe(true);
    expect(sent?.answer).toEqual({ outcome: "resealed" });
    const after = await rowOf(target, userId as string);
    expect({ secretSealed: after["secretSealed"], backupCodeHashes: after["backupCodeHashes"] }).toEqual({ secretSealed: next.secretSealed, backupCodeHashes: next.backupCodeHashes });
    expect(await allUnder(await aesKey(CURRENT), after as Any)).toBe(true);

    // No key, secret or environment value crosses to the component either way.
    const crossed = JSON.stringify(control.resealCalls);
    for (const value of [CURRENT, PREVIOUS, ...target.env.secrets]) expect(crossed.includes(value)).toBe(false);
  });

  it("refuses without EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS, naming it and no value, and writes nothing", async () => {
    const target = await world({ withPrevious: false });
    const [userId] = await seed(target, 1, await values(PREVIOUS));
    const thrown = await reseal(target).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Error);
    const message = String((thrown as Error).message);
    expect(message).toContain("EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS");
    for (const value of [CURRENT, ...target.env.secrets]) expect(message.includes(value)).toBe(false);
    expect(control.resealCalls.filter((call) => call.kind === "mutation")).toEqual([]);
    expect(await allUnder(await aesKey(PREVIOUS), await rowOf(target, userId as string))).toBe(true);
  });

  it("throws at the call when the component or the options are not what they must be", async () => {
    const target = await world();
    expect(() => createSecondFactorReseal(undefined as never, { config: target.config })).toThrow(/createSecondFactorReseal/);
    expect(() => createSecondFactorReseal(target.component, {} as never)).toThrow(/config must be the object validateConfig returned/);
  });
});
