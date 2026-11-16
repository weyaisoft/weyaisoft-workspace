// SPDX-License-Identifier: MIT
// qs browser (scripts/quickstart-harness, IMP-0132): a headless Chromium that keeps its cookies between calls, so an agent
// without a screen can sign up and show the signed-in page. Run it inside the VM through `qs browser`.
//
//   qs browser goto <url> fill <label> <value> click <name> labels text wait <ms> shot <file>
//
// The actions run in the order given. `fill` finds the field by its label, then its placeholder. `click` finds a button
// or link by its name, then any element with that text. `labels` lists the fields and buttons on the page. `text` prints
// the page's visible text. `shot` saves a full-page PNG and records the time: the run ends at the last one.
import { appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const home = process.env.QS_HOME ?? `${process.env.HOME}/qs`;
const { chromium } = createRequire(`${home}/tools/package.json`)("playwright");
const log = `${home}/log/commands.tsv`;
const row = (kind, rc, text) => appendFileSync(log, `${kind}\tbrowser\t${(Date.now() / 1000).toFixed(3)}\t${rc}\t${text.replace(/[\t\n]/g, " ")}\n`);

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("usage: qs browser goto <url> fill <label> <value> click <name> labels text wait <ms> shot <file>");
  process.exit(2);
}
mkdirSync(`${home}/log`, { recursive: true });
row("S", "", `qs browser ${args.join(" ")}`);
let status = 0;
const context = await chromium.launchPersistentContext(`${home}/profile`, { headless: true, viewport: { width: 1280, height: 800 } });
try {
  const page = context.pages()[0] ?? (await context.newPage());
  const settle = () => page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => undefined);
  const take = (count) => args.splice(0, count);
  while (args.length > 0) {
    const [action] = take(1);
    if (action === "goto") {
      await page.goto(take(1)[0], { waitUntil: "load" });
      await settle();
    } else if (action === "fill") {
      const [label, value] = take(2);
      const byLabel = page.getByLabel(label, { exact: false });
      const field = (await byLabel.count()) > 0 ? byLabel.first() : page.getByPlaceholder(label, { exact: false }).first();
      await field.fill(value, { timeout: 10000 });
    } else if (action === "click") {
      const [name] = take(1);
      const byRole = page.getByRole("button", { name }).or(page.getByRole("link", { name }));
      const target = (await byRole.count()) > 0 ? byRole.first() : page.getByText(name, { exact: false }).first();
      await target.click({ timeout: 10000 });
      await settle();
    } else if (action === "wait") {
      await page.waitForTimeout(Number(take(1)[0]));
    } else if (action === "text") {
      console.log(await page.locator("body").innerText());
    } else if (action === "labels") {
      const found = await page.evaluate(() => [
        ...[...document.querySelectorAll("input,select,textarea")].map((el) => `field: ${el.labels?.[0]?.innerText ?? el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.name ?? ""} (${el.type})`),
        ...[...document.querySelectorAll("button,a")].map((el) => `${el.tagName.toLowerCase()}: ${(el.innerText || el.getAttribute("aria-label") || "").trim()}`),
      ]);
      console.log(found.join("\n"));
    } else if (action === "shot") {
      const file = take(1)[0];
      await page.screenshot({ path: file, fullPage: true });
      row("P", "", file);
      console.log(`saved ${file} (${page.url()})`);
    } else {
      throw new Error(`unknown action '${action}'`);
    }
  }
} catch (error) {
  console.error(`qs browser: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  status = 1;
} finally {
  await context.close();
  row("E", String(status), "");
}
process.exit(status);
