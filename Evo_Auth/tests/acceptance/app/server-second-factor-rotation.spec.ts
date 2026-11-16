// TST-0228 (REQ-0210, REQ-0211, REQ-0212, REQ-0215, ARC-0146): rotating EVO_AUTH_SECOND_FACTOR_KEY on the second
// example, in each engine. Two people turn on two-step sign-in with an authenticator and backup codes. The operator sets
// EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS to the key's value and the key to a new one, and restarts the server. One person
// signs in with an authenticator code and the other with a backup code, each answered as before, and each sign-in moves
// that person's stored values to the new key. The operator runs evo-auth-server second-factor reseal until it reports
// 0 and 0, removes the previous key and restarts; both sign in again with an authenticator code, with no 503 and no
// wrong-code refusal (the guards fail the case on any failed load). The stack is the worker's, shared with its other
// cases, so the case leaves it with every row under the new key and no previous key.

import { type Page, expect } from "@playwright/test";
import { accountMenuOf, emailOf, hasSession, nameOf } from "./email-fixtures.js";
import { passwordOf, signOut, signUp } from "./password-cases.js";
import { finishWithCode, profileId, setUpFromProfile, toSecondStep, tryBackupCode } from "./second-factor-cases.js";
import { settle } from "./fixtures.js";
import { test } from "./server-fixtures.js";

const ALL_CURRENT = Array.from({ length: 11 }, () => "current");
const ALL_PREVIOUS = Array.from({ length: 11 }, () => "previous");

test.describe("server: rotating the second-factor key", () => {
  test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("an authenticator code and a backup code sign in under both keys, the reseal reaches 0 and 0, and sign-in works on the new key alone", async ({ page, context, newContext, browserName, server }) => {
    test.setTimeout(600_000);
    const people: { page: Page; address: string; password: string; id: string; authenticator: Awaited<ReturnType<typeof setUpFromProfile>>["authenticator"]; codes: string[] }[] = [];
    const otherContext = await newContext();
    for (const [label, where, inContext] of [["rotatecode", page, context], ["rotatebackup", await otherContext.newPage(), otherContext]] as const) {
      const address = emailOf(label, browserName);
      const password = passwordOf(label, browserName);
      await signUp(where, inContext, address, password);
      const { authenticator, codes } = await setUpFromProfile(where, password);
      const id = await profileId(where);
      expect(await server.secondFactorKeysOf(id)).toEqual(ALL_CURRENT);
      await signOut(where, nameOf(address));
      people.push({ page: where, address, password, id, authenticator, codes });
    }
    const [byCode, byBackup] = people as [(typeof people)[0], (typeof people)[0]];

    // The operator's first two steps: the old key as the previous one, a new key, and a restart. Pages are parked
    // while the server restarts.
    for (const person of people) await person.page.goto("about:blank");
    await server.rotateSecondFactorKey();
    for (const person of people) expect(await server.secondFactorKeysOf(person.id)).toEqual(ALL_PREVIOUS);

    // An authenticator code signs in as before and moves the row to the new key.
    await toSecondStep(byCode.page, byCode.address, byCode.password);
    await finishWithCode(byCode.page, byCode.address, await byCode.authenticator.next());
    expect(await server.secondFactorKeysOf(byCode.id)).toEqual(ALL_CURRENT);

    // A backup code signs in as before, is used up, and the row's other values move to the new key.
    await toSecondStep(byBackup.page, byBackup.address, byBackup.password);
    await tryBackupCode(byBackup.page, byBackup.codes[0] as string);
    await expect(accountMenuOf(byBackup.page, byBackup.address)).toBeVisible({ timeout: 30_000 });
    await settle(byBackup.page);
    expect(await server.secondFactorKeysOf(byBackup.id)).toEqual(ALL_CURRENT.slice(1));

    // The third step: the reseal, run until it reports 0 and 0 (other cases' people in this worker are moved with it).
    let last = await server.resealSecondFactors();
    for (let run = 1; run < 3 && last.code !== 0; run += 1) last = await server.resealSecondFactors();
    expect(last.code, last.output).toBe(0);
    expect(last.output).toContain("Still under the previous key: 0");
    expect(last.output).toContain("Open under neither key: 0");
    expect(last.output).not.toContain(byCode.codes[1] as string);

    // The last step: the previous key removed and the server restarted; both sign in on the new key alone.
    for (const person of people) {
      await signOut(person.page, nameOf(person.address));
      await person.page.goto("about:blank");
    }
    await server.dropPreviousSecondFactorKey();
    for (const person of people) {
      await toSecondStep(person.page, person.address, person.password);
      await finishWithCode(person.page, person.address, await person.authenticator.next());
      expect(await hasSession(person.page)).toBe(true);
      expect(await server.secondFactorKeysOf(person.id)).toEqual(person === byCode ? ALL_CURRENT : ALL_CURRENT.slice(1));
    }
  });
});
