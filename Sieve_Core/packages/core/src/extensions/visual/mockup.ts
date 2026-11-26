/**
 * An HTML mockup's structure (docs/design/visual-atlas.md §13): rendered once, when the reference is proposed, in the
 * same hidden headless browser as a capture, at the reference's viewport, for its regions only. No picture of it is
 * kept or compared: a mockup is compared by structure (and description), never by pixels, since it isn't a render of
 * the app.
 */
import { pathToFileURL } from "node:url";
import type { Config } from "../../config.js";
import { redact } from "../../parts/record.js";
import { findBrowser, openPage } from "./browser.js";
import { settings } from "./capture.js";
import { regionsOf, STYLES, type AxNode, type Region, type Snapshot } from "./regions.js";

export async function mockupRegions(c: Config, file: string, viewport: { width: number; height: number; scale: number }, colorScheme: string | null): Promise<Region[]> {
  const s = settings(c);
  const browser = findBrowser(s.browser);
  if (!browser) throw new Error(s.browser ? `the browser set in visual.browser isn't there: ${s.browser}` : "no Chrome, Edge or Chromium found; set visual.browser to one");
  const page = await openPage(browser, s.load_wait_ms);
  try {
    await page.send("Page.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.scale, mobile: false });
    if (colorScheme) await page.send("Emulation.setEmulatedMedia", { media: "", features: [{ name: "prefers-color-scheme", value: colorScheme }] });
    const loaded = page.next("Page.loadEventFired", s.load_wait_ms);
    await page.send("Page.navigate", { url: pathToFileURL(file).href });
    await loaded;
    await new Promise((r) => setTimeout(r, s.settle_ms));
    const snap = (await page.send("DOMSnapshot.captureSnapshot", { computedStyles: [...STYLES], includeDOMRects: true })) as unknown as Snapshot;
    const ax = ((await page.send("Accessibility.getFullAXTree")) as { nodes?: AxNode[] }).nodes ?? [];
    return regionsOf(snap, ax, (t) => redact(c, t), viewport).regions;
  } finally {
    await page.close();
  }
}
