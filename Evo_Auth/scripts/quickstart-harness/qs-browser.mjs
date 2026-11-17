// SPDX-License-Identifier: MIT
// qs browser (scripts/quickstart-harness, IMP-0132): a headless Chromium that keeps ONE page between calls, so an agent
// without a screen can fill a form in one call, read a code from a terminal with `qs read`, and enter it in the next, on the
// same page. Run it inside the VM through `qs browser`.
//
//   qs browser goto <url> fill <label> <value> click <name> labels text wait <ms> shot <file> url close
//
// The actions run in the order given, on the page the last call left. The first call starts a small background server that
// owns the browser; `qs stop` (or `close`) ends it. `fill` finds the field by its label, then its placeholder. `click` finds
// a button or link by its name, then any element with that text. `labels` lists the fields and buttons on the page. `text`
// prints the page's visible text. `url` prints the page's address. `shot` saves a full-page PNG and records the time: the
// run ends at the last one. `goto` is only needed to open a page: leave it out to carry on with the current one.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const home = process.env.QS_HOME ?? `${process.env.HOME}/qs`;
const log = `${home}/log/commands.tsv`;
const portFile = `${home}/browser.port`;
const row = (kind, rc, text) => appendFileSync(log, `${kind}\tbrowser\t${(Date.now() / 1000).toFixed(3)}\t${rc}\t${text.replace(/[\t\n]/g, " ")}\n`);
mkdirSync(`${home}/log`, { recursive: true });

/** Runs actions on the page; returns what to print and the exit status. */
async function perform(page, args) {
  let out = "";
  let err = "";
  let status = 0;
  const say = (text) => {
    out += `${text}\n`;
  };
  const settle = () => page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => undefined);
  const take = (count) => args.splice(0, count);
  try {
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
        say(await page.locator("body").innerText());
      } else if (action === "url") {
        say(page.url());
      } else if (action === "labels") {
        const found = await page.evaluate(() => [
          ...[...document.querySelectorAll("input,select,textarea")].map((el) => `field: ${el.labels?.[0]?.innerText ?? el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.name ?? ""} (${el.type})`),
          ...[...document.querySelectorAll("button,a")].map((el) => `${el.tagName.toLowerCase()}: ${(el.innerText || el.getAttribute("aria-label") || "").trim()}`),
        ]);
        say(found.join("\n"));
      } else if (action === "shot") {
        const file = take(1)[0];
        await page.screenshot({ path: file, fullPage: true });
        row("P", "", file);
        say(`saved ${file} (${page.url()})`);
      } else {
        throw new Error(`unknown action '${action}'`);
      }
    }
  } catch (error) {
    err = `qs browser: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}\n`;
    status = 1;
  }
  return { out, err, status };
}

async function serve() {
  const { chromium } = createRequire(`${home}/tools/package.json`)("playwright");
  const context = await chromium.launchPersistentContext(`${home}/profile`, { headless: true, viewport: { width: 1280, height: 800 } });
  const page = context.pages()[0] ?? (await context.newPage());
  let queue = Promise.resolve();
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const args = JSON.parse(body);
      if (args[0] === "close") {
        res.end(JSON.stringify({ out: "closed\n", err: "", status: 0 }));
        rmSync(portFile, { force: true });
        context.close().finally(() => process.exit(0));
        return;
      }
      queue = queue.then(() => perform(page, args)).then((result) => res.end(JSON.stringify(result)));
    });
  });
  server.listen(0, "127.0.0.1", () => writeFileSync(portFile, String(server.address().port)));
}

function send(port, args) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "POST", path: "/" }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve(JSON.parse(body)));
    });
    req.on("error", reject);
    req.end(JSON.stringify(args));
  });
}

async function running() {
  if (!existsSync(portFile)) return undefined;
  const port = Number(readFileSync(portFile, "utf8"));
  try {
    await send(port, ["url"]);
    return port;
  } catch {
    rmSync(portFile, { force: true });
    return undefined;
  }
}

if (process.argv[2] === "--serve") {
  await serve();
} else {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("usage: qs browser goto <url> fill <label> <value> click <name> labels text url wait <ms> shot <file> close");
    process.exit(2);
  }
  if (args[0] === "close") {
    const port = await running();
    if (port) await send(port, ["close"]);
    process.exit(0);
  }
  row("S", "", `qs browser ${args.join(" ")}`);
  let port = await running();
  if (!port) {
    spawn(process.execPath, [fileURLToPath(import.meta.url), "--serve"], { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, QS_HOME: home } }).unref();
    for (let i = 0; i < 150 && !port; i++) {
      await new Promise((r) => setTimeout(r, 200));
      port = await running();
    }
  }
  let result = { out: "", err: "qs browser: the browser did not start\n", status: 1 };
  if (port) result = await send(port, args);
  process.stdout.write(result.out);
  process.stderr.write(result.err);
  row("E", String(result.status), "");
  process.exit(result.status);
}
