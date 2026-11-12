// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0047 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0023 TST-0062
// Acceptance 2 (TST-0023): a reload renders signed in from the server, with no signed-out flash and no redirect while
// the session cookie is valid, and one handshake keeps the user signed in once the access token has expired. The first
// HTML is read three ways: a raw request (no script ever runs), a context with scripts turned off, and a recording of
// what the real page painted from its first mutation on.

import { COOKIES, cookieValue, expect, fakeUser, settle, signIn, test, watchTraffic } from "./fixtures.js";

// Records, from the first mutation of each document, which account control the header shows and when the browser
// painted. Written into the page before any of its own script runs.
const PAINT_RECORDER = `
(() => {
  const samples = [];
  const paints = [];
  const signature = () => {
    const account = document.querySelector(".site-account");
    if (account === null) return "none";
    if (account.querySelector('button[aria-label^="Account menu"]') !== null) return "signed-in";
    if (account.querySelector('a[href="/sign-in"]') !== null) return "signed-out";
    return "none";
  };
  const note = () => {
    const sig = signature();
    if (samples.length === 0 || samples[samples.length - 1].sig !== sig) samples.push({ sig, at: performance.now() });
  };
  new MutationObserver(note).observe(document, { childList: true, subtree: true });
  note();
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) paints.push({ name: entry.name, at: entry.startTime });
    }).observe({ type: "paint", buffered: true });
  } catch {
    // This engine reports no paint entries.
  }
  window.__evoPaint = { samples, paints };
})();
`;

interface Paint {
  samples: { sig: string; at: number }[];
  paints: { name: string; at: number }[];
}

test("a reload renders signed in from the server with no flash and no redirect", async ({ page, context, stack, newContext }) => {
  const user = fakeUser(2001);
  await signIn(page, stack, user);

  // The first HTML, with no script run: the user, signed in, and nothing that says signed out.
  const raw = await context.request.get("/", { maxRedirects: 0 });
  expect(raw.status()).toBe(200);
  const html = await raw.text();
  expect(html).toContain(`Account menu for ${user.name}`);
  expect(html).toContain("You are signed in.");
  expect(html).not.toContain("You are signed out.");
  expect(html).not.toContain('href="/sign-in"');

  // The same page in a context that runs no script: the server's markup alone shows the signed-in user.
  const plain = await newContext({ javaScriptEnabled: false, storageState: await context.storageState() });
  const plainPage = await plain.newPage();
  const plainResponse = await plainPage.goto("/");
  expect(plainResponse?.status()).toBe(200);
  expect(plainResponse?.request().redirectedFrom()).toBeNull();
  await expect(plainPage.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
  await expect(plainPage.getByText("You are signed in.")).toBeVisible();

  // The real page, reloaded: one document, no redirect, and no moment at which the header said signed out.
  await context.addInitScript(PAINT_RECORDER);
  const traffic = watchTraffic(page);
  await page.reload();
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
  await settle(page);
  const painted = await page.evaluate(() => (window as unknown as { __evoPaint: Paint }).__evoPaint);
  const seen = painted.samples.map((sample) => sample.sig).filter((sig) => sig !== "none");
  expect(seen, "the header never showed a signed-out control").not.toContain("signed-out");
  expect(seen[0]).toBe("signed-in");
  const firstPaint = painted.paints.find((entry) => entry.name === "first-contentful-paint") ?? painted.paints[0];
  const firstSignedIn = painted.samples.find((sample) => sample.sig === "signed-in");
  if (firstPaint !== undefined && firstSignedIn !== undefined) {
    expect(firstSignedIn.at, "signed in was in the document before the first paint").toBeLessThanOrEqual(firstPaint.at);
  }
  await expect.poll(() => traffic.paths()).toEqual(["/"]);
  expect(traffic.documents[0]?.status).toBe(200);
  expect(traffic.handshakes()).toEqual([]);

  // The access token has expired (the browser drops the session cookie at its Max-Age): one handshake, then signed in.
  await context.clearCookies({ name: COOKIES.session });
  expect(await cookieValue(context, COOKIES.session)).toBeNull();
  expect(await cookieValue(context, COOKIES.uat), "uat still names the session").not.toBeNull();
  const expired = watchTraffic(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
  await settle(page);
  await expect.poll(() => expired.paths(), { message: "the page, the one handshake, the page again" }).toEqual(["/", "/auth/handshake?redirect=%2F", "/?evo_hs=1"]);
  expect(expired.handshakes(), "exactly one handshake").toHaveLength(1);
  expect(expired.documents.at(-1)?.status).toBe(200);
  expect(await cookieValue(context, COOKIES.session), "the handshake set a new session cookie").not.toBeNull();

  // And the next reload needs none.
  // (Opened by its address: WebKit reloads the address a page was first loaded from, which for this page is the marked one.)
  const after = watchTraffic(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
  expect(after.handshakes()).toEqual([]);
  await expect.poll(() => after.paths()).toEqual(["/"]);
  expect(after.documents[0]?.status).toBe(200);
});
