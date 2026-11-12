// trace: BRN-0042 REQ-0053 ARC-0025 IMP-0029 TST-0037
// Isolated browser acceptance checks. Does not edit the repository's source records.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../app/node_modules/playwright-core/index.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const python = join(root, 'temp/traceability-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
assert(existsSync(python), 'Create the documented traceability validation environment first.');
const servers = [];
let browser;
let checks = 0;
const readerOnly = process.argv.includes('--reader-focus');
const positionOnly = process.argv.includes('--tooltip-position');
const refIndex = process.argv.indexOf('--assets-ref');
const assetsRef = refIndex < 0 ? null : process.argv[refIndex + 1];
assert(refIndex < 0 || (positionOnly && /^[a-f0-9]{40}$/.test(assetsRef || '')), '--assets-ref requires --tooltip-position and a full commit SHA');
const fixture = await mkdtemp(join(root, 'temp/dashboard-browser-'));
const check = (condition, message) => { assert(condition, message); checks++; };
async function put(path, text) {
  await mkdir(resolve(fixture, path, '..'), { recursive: true });
  await writeFile(join(fixture, path), text);
}
function item(id, status, title = `${id} example`) {
  return `- id: ${id}\n  title: '${title}'\n  description: 'A source-linked example with Unicode: café.'\n  status: ${status}\n  revision: 1\n  links: []\n  history: []\n  evidence: []\n`;
}
const implementation = (status, testStatus = 'accepted') => `items:\n${item('IMP-0001', status, 'Build the example')}${item('TST-0001', 'verified', 'Verify the example')}${item('IMP-0002', 'retired', 'Retired work')}${item('TST-0002', testStatus, 'Unverified test')}`;
const initialChangelog = 'entries:\n- date: 2026-10-30\n  summary: Completed example\n  status: verified\n  verification: [Passed]\n';
async function tooltipGeometryChecks(page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  async function near(popupSelector, anchorSelector, label, pointer = null) {
    const result = await page.evaluate(({ popupSelector, anchorSelector, pointer }) => {
      const popup = document.querySelector(popupSelector);
      const r = popup.getBoundingClientRect();
      const a = pointer ? { left: pointer.x, right: pointer.x, top: pointer.y, bottom: pointer.y } : document.querySelector(anchorSelector).getBoundingClientRect();
      const view = visualViewport;
      const left = view?.offsetLeft || 0, top = view?.offsetTop || 0;
      const right = left + (view?.width || innerWidth), bottom = top + (view?.height || innerHeight);
      const centre = (a.left + a.right) / 2;
      const canCentre = centre - r.width / 2 >= left + 12 && centre + r.width / 2 <= right - 12;
      const aboveGap = a.top - r.bottom, belowGap = r.top - a.bottom;
      const roomAbove = a.top - r.height - 8 >= top + 12;
      return { open: popup.matches(':popover-open'), aboveGap, belowGap,
        centred: !canCentre || Math.abs(r.left + r.width / 2 - centre) < 1.5,
        pointsAtAnchor: pointer ? centre >= r.left - 1 && centre <= r.right + 1 : Math.min(r.right, a.right) > Math.max(r.left, a.left),
        beside: Math.abs((roomAbove ? aboveGap : belowGap) - 8) < 1.5,
        fits: r.left >= left && r.top >= top && r.right <= right + 1 && r.bottom <= bottom + 1,
        anchor: { left: a.left, right: a.right, top: a.top, bottom: a.bottom }, popup: r.toJSON() };
    }, { popupSelector, anchorSelector, pointer });
    check(result.open && result.centred && result.pointsAtAnchor && result.beside && result.fits, `${label}: ${JSON.stringify(result)}`);
  }
  await put('changelog.yaml', JSON.stringify({ entries: [
    { date: '2026-10-29', status: 'verified', summary: 'Earlier entry' },
    { date: '2026-10-30', status: 'verified', summary: 'Current entry' },
  ] }));
  await page.waitForSelector('svg .date-mark');
  for (const theme of ['light', 'dark']) {
    if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#theme-toggle').click();
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const zoom of [1, 1.25, .8, 2]) {
        await page.evaluate(zoom => { document.body.style.zoom = String(zoom); }, zoom);
        await page.locator('#help-button-chart-delivery').evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
        await page.locator('#help-button-chart-delivery').click();
        await near('#help-content-chart-delivery', '#help-button-chart-delivery', `${theme} help at ${width}px / ${zoom}`);
        await page.evaluate(() => window.scrollBy(0, 60));
        await settle();
        await near('#help-content-chart-delivery', '#help-button-chart-delivery', 'Help remains attached after scrolling');
        await page.keyboard.press('Escape');
        const target = page.locator('#chart-delivery-accepted');
        await target.scrollIntoViewIfNeeded();
        await target.evaluate(node => node.addEventListener('pointermove', event => { window.testTooltipPointer = { x: event.clientX, y: event.clientY }; }));
        const box = await target.boundingBox();
        await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2);
        const point = await page.evaluate(() => window.testTooltipPointer);
        await near('#tip-delivery', null, 'Bar tooltip follows the actual pointer', point);
        await page.mouse.move(1, 1);
        await target.focus();
        await near('#tip-delivery', '#chart-delivery-accepted .chart-bar', 'Keyboard tooltip stays beside the bar');
        await page.keyboard.press('Escape');
        const date = page.locator('#chart-date-2026-10-29');
        await date.scrollIntoViewIfNeeded();
        await date.focus();
        await near('#tip-completions', '#chart-date-2026-10-29 .chart-bar', 'Date tooltip stays beside the bar');
        await page.keyboard.press('Escape');
      }
    }
  }
  await page.evaluate(() => { document.body.style.zoom = '1'; });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('#help-button-chart-delivery').click();
  await page.evaluate(() => { document.body.style.zoom = '1.25'; });
  await settle();
  await near('#help-content-chart-delivery', '#help-button-chart-delivery', 'Open help follows a scale change');
  await page.keyboard.press('Escape');
  await page.evaluate(() => Object.defineProperty(document.querySelector('#help-content-chart-delivery'), 'currentCSSZoom', { value: undefined, configurable: true }));
  await page.locator('#help-button-chart-delivery').click();
  await near('#help-content-chart-delivery', '#help-button-chart-delivery', 'Measured-scale fallback keeps the tooltip attached');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { delete document.querySelector('#help-content-chart-delivery').currentCSSZoom; document.body.style.zoom = '1'; });
  await page.setViewportSize({ width: 1440, height: 400 });
  await page.locator('#help-button-chart-delivery').click();
  await page.evaluate(() => { const r = document.querySelector('#help-button-chart-delivery').getBoundingClientRect(); window.scrollBy(0, r.top - 16); });
  await settle();
  await near('#help-content-chart-delivery', '#help-button-chart-delivery', 'Help flips below an icon at the top edge');
  await page.evaluate(() => { const r = document.querySelector('#help-button-chart-delivery').getBoundingClientRect(); window.scrollBy(0, r.bottom + 20); });
  await settle();
  check(await page.locator('#help-content-chart-delivery').isHidden(), 'Help closes when its icon scrolls out of view');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 });
  await page.locator('#theme-toggle').focus();
  await page.locator('#help-button-chart-delivery').focus();
  await near('#help-content-chart-delivery', '#help-button-chart-delivery', 'Help fits the zoomed visual viewport');
  await page.keyboard.press('Escape');
  await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await session.detach();
  await page.locator('[data-tab="documents"]').click();
  await page.locator('[data-document="PRD/guide.md"]').click();
  await page.waitForSelector('#reader-content h2');
  await page.evaluate(() => { document.body.style.zoom = '1.25'; });
  await page.locator('#help-button-reader').click();
  await near('#help-content-reader', '#help-button-reader', 'Reader help remains attached inside a scaled dialog');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.body.style.zoom = '1'; });
  await page.locator('[data-tab="overview"]').click();
  await put('changelog.yaml', initialChangelog);
  await page.waitForFunction(() => document.querySelectorAll('.date-mark').length === 1);
}
async function headingHelpChecks(page, origin) {
  await page.locator('[data-tab="overview"]').click();
  check(await page.locator('.chart-description, .release-note, .metric .note').count() === 0, 'Explanations are removed from the page body');
  const button = page.locator('#help-button-chart-delivery');
  const popup = page.locator('#help-content-chart-delivery');
  check(await button.getAttribute('aria-describedby') === 'help-content-chart-delivery', 'Help is associated with its heading button');
  check(await popup.isHidden(), 'Heading help starts hidden');
  await button.hover();
  check(await popup.isVisible(), 'Hover opens heading help');
  await popup.hover();
  await page.waitForTimeout(200);
  check(await popup.isVisible(), 'Help remains readable when the pointer moves over it');
  await page.mouse.move(1, 1);
  await popup.waitFor({ state: 'hidden' });
  await button.focus();
  check(await popup.isVisible(), 'Keyboard focus opens heading help');
  await page.keyboard.press('Escape');
  check(await popup.isHidden() && await button.evaluate(node => node === document.activeElement), 'Escape dismisses help without moving keyboard focus');
  await button.click();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(200);
  check(await popup.isVisible(), 'Click keeps help open after the pointer leaves');
  const oldButton = await button.elementHandle();
  await put('PRD/implementation.yaml', implementation('accepted') + '\n# help refresh\n');
  await page.waitForFunction(node => !node.isConnected, oldButton);
  check(await popup.isVisible() && await button.getAttribute('aria-expanded') === 'true', 'Source refresh preserves pinned help');
  await button.click();
  check(await popup.isHidden(), 'A second click closes pinned help');
  await button.click();
  await page.locator('h1').click();
  check(await popup.isHidden(), 'Clicking outside closes help');
  for (const mode of ['light', 'dark']) {
    if (await page.locator('html').getAttribute('data-theme') !== mode) await page.locator('#theme-toggle').click();
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 760 });
      for (const tab of ['overview', 'plan', 'work', 'verification', 'documents', 'records']) {
        await page.locator(`[data-tab="${tab}"]`).click();
        const ids = await page.locator('#main .help-button').evaluateAll(nodes => nodes.map(node => node.id));
        check(ids.length > 0, `${tab} has heading help`);
        for (const id of ids) {
          const target = page.locator(`[id="${id}"]`);
          await target.click();
          const contentId = await target.getAttribute('aria-describedby');
          const fits = await page.locator(`[id="${contentId}"]`).evaluate(node => {
            const r = node.getBoundingClientRect();
            return node.matches(':popover-open') && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
          });
          check(fits, `${mode} ${id} fits at ${width}px`);
          await page.keyboard.press('Escape');
        }
        await overflow(page, `${mode} ${tab} with heading help at ${width}px`);
      }
      await page.locator('[data-tab="documents"]').click();
      await page.locator('[data-document="PRD/guide.md"]').click();
      await page.waitForSelector('#reader-content h2');
      check(await page.locator('.help-popup:popover-open').count() === 0, 'Opening a document does not open help automatically');
      await page.locator('#help-button-reader').click();
      check(await page.locator('#help-content-reader').evaluate(node => {
        const r = node.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return node.matches(':popover-open') && (hit === node || node.contains(hit));
      }), 'Reader help appears above the modal');
      await page.keyboard.press('Escape');
      check(await page.locator('#help-content-reader').isHidden() && await page.locator('#reader').isVisible(), 'Escape closes reader help before closing the reader');
      await page.keyboard.press('Escape');
    }
  }
  const touchContext = await browser.newContext({ viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const touch = await touchContext.newPage();
  await touch.goto(origin);
  await touch.locator('#help-button-chart-delivery').tap();
  check(await touch.locator('#help-content-chart-delivery').isVisible(), 'Touch opens heading help');
  await touch.locator('#help-button-chart-delivery').tap();
  check(await touch.locator('#help-content-chart-delivery').isHidden(), 'A second tap closes heading help');
  await touchContext.close();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('[data-tab="overview"]').click();
}
async function themeAndCharts(page, origin) {
  check(await page.locator('html').getAttribute('data-theme') === 'light', 'Theme initially follows the light system preference');
  await page.locator('#theme-toggle').click();
  check(await page.locator('html').getAttribute('data-theme') === 'dark', 'Theme toggle enables dark mode');
  await page.reload();
  await page.waitForSelector('.live-charts');
  check(await page.locator('#theme-toggle').getAttribute('aria-pressed') === 'true', 'Dark choice survives reload');
  const other = await page.context().newPage();
  await other.goto(origin);
  check(await other.locator('html').getAttribute('data-theme') === 'dark', 'Dark choice persists across tabs');
  await other.close();
  const statusCounts = async chart => page.locator(`[data-chart="${chart}"] .chart-row`).evaluateAll(rows => Object.fromEntries(rows.map(row => [row.dataset.status, Number(row.dataset.count)])));
  check(JSON.stringify(await statusCounts('delivery')) === JSON.stringify({ draft: 0, accepted: 1, implemented: 0, verified: 0 }), 'Delivery chart preserves status and excludes retired items');
  check((await statusCounts('tests')).verified === 1, 'Test chart counts only the verified test');
  await page.locator('#chart-delivery-accepted').focus();
  check(await page.locator('#tip-delivery').isVisible(), 'Keyboard focus opens the exact-count tooltip');
  check((await page.locator('#tip-delivery').textContent()).includes('1'), 'Tooltip count agrees with the source');
  await page.keyboard.press('Escape');
  check(await page.locator('#tip-delivery').isHidden(), 'Escape dismisses a chart tooltip');
  await page.locator('#chart-delivery-accepted').hover();
  check(await page.locator('#tip-delivery').isVisible(), 'Pointer hover opens the same tooltip');
  await page.locator('#chart-delivery-accepted').click();
  check(await page.locator('#filter-stage').inputValue() === 'IMP' && await page.locator('#filter-status').inputValue() === 'accepted', 'Delivery bar opens the matching stage and status');
  await page.locator('[data-tab="overview"]').click();
  await page.locator('[data-chart="tests"] details > summary').click();
  await put('PRD/implementation.yaml', implementation('implemented', 'verified'));
  await page.waitForFunction(() => document.querySelector('#chart-tests-verified')?.dataset.count === '2');
  check((await statusCounts('delivery')).implemented === 1, 'Live source edits redraw delivery counts');
  check(await page.locator('[data-chart="tests"] details').getAttribute('open') !== null, 'Live chart updates preserve the data-table expansion');
  check(await page.locator('html').getAttribute('data-theme') === 'dark', 'Source refresh preserves the selected theme');
  await page.locator('#chart-tests-verified').click();
  check(await page.locator('#filter-status').inputValue() === 'verified' && await page.locator('details.record').count() === 2, 'Test bar opens exactly the verified tests');
  await page.locator('[data-tab="overview"]').click();
  const dated = (date, status = 'verified') => ({ date, status, summary: `Work on ${date}` });
  await put('changelog.yaml', JSON.stringify({ entries: [dated('2026-10-29'), dated('2026-10-29'), dated('2026-10-30'), { ...dated('2026-10-28'), summary: 'Mentions 2026-10-29, but was recorded on another date' }, dated('2026-10-27', 'accepted'), dated('2026-02-31'), { status: 'verified', summary: 'Undated work' }] }));
  await page.waitForSelector('[data-chart="completions"] svg .date-mark');
  const dates = await page.locator('.date-mark').evaluateAll(rows => Object.fromEntries(rows.map(row => [row.dataset.date, Number(row.dataset.count)])));
  check(JSON.stringify(dates) === JSON.stringify({ '2026-10-28': 1, '2026-10-29': 2, '2026-10-30': 1 }), 'Completion bars count verified entries by valid recorded date only');
  check((await page.locator('[data-chart="completions"]').textContent()).includes('2 verified entries have no valid date'), 'Undated and impossible dates are reported, not guessed');
  await page.locator('#chart-date-2026-10-29').focus();
  check(await page.locator('#tip-completions').isVisible(), 'Date chart has keyboard tooltips');
  await page.keyboard.press('Enter');
  check((await page.locator('.date-filter').textContent()).includes('29 Oct 2026') && await page.locator('details.record').count() === 2, 'Date bar filters the actual recorded date, not dates mentioned in prose');
  await page.getByRole('button', { name: 'Clear date filter' }).click();
  check(await page.locator('details.record').count() === 6, 'The explicit recorded-date filter can be cleared');
  await page.locator('[data-tab="overview"]').click();
  for (const theme of ['light', 'dark']) {
    if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#theme-toggle').click();
    const contrast = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement);
      const luminance = hex => {
        const values = hex.trim().replace('#', '');
        const expanded = values.length === 3 ? [...values].map(c => c + c).join('') : values;
        const channels = expanded.match(/../g).map(x => parseInt(x, 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
        return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
      };
      const ratio = (a, b) => { const values = [luminance(css.getPropertyValue(a)), luminance(css.getPropertyValue(b))].sort((a, b) => b - a); return (values[0] + .05) / (values[1] + .05); };
      return { text: ratio('--ink', '--paper'), muted: ratio('--muted', '--paper'), link: ratio('--blue', '--paper'), mark: ratio('--chart-fill', '--paper') };
    });
    check(contrast.text >= 4.5 && contrast.muted >= 4.5 && contrast.link >= 4.5 && contrast.mark >= 3, `${theme}: text and chart marks meet contrast requirements`);
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const tab of ['overview', 'plan', 'work', 'verification', 'documents', 'records']) {
        await page.locator(`[data-tab="${tab}"]`).click();
        await overflow(page, `${theme} ${tab} at ${width}px`);
        check(await page.locator('html').getAttribute('data-theme') === theme, `${tab} preserves ${theme} mode`);
      }
      await page.locator('[data-tab="documents"]').click();
      await page.locator('[data-document="PRD/guide.md"]').click();
      await page.waitForSelector('#reader-content h2');
      check(await page.locator('#reader').evaluate(node => getComputedStyle(node).backgroundColor === getComputedStyle(document.querySelector('.doc-card')).backgroundColor), `${theme} reader uses the themed paper surface`);
      await overflow(page, `${theme} reader at ${width}px`);
      await page.keyboard.press('Escape');
    }
  }
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.locator('[data-tab="overview"]').click();
  await put('changelog.yaml', JSON.stringify({ entries: Array.from({ length: 12 }, (_, i) => dated(`2026-01-${String(i + 1).padStart(2, '0')}`)) }));
  await page.waitForFunction(() => document.querySelectorAll('.date-mark').length === 12);
  check(await page.locator('.date-scroll').evaluate(node => node.scrollWidth > node.clientWidth), 'Long date series scroll within the chart without dropping dates');
  await overflow(page, 'Long date series at 320px');
  await page.emulateMedia({ forcedColors: 'active' });
  check(await page.locator('.chart-bar').first().evaluate(node => getComputedStyle(node).fill.includes('chart-hatch')), 'Forced-colour charts retain their hatch encoding');
  await page.emulateMedia({ forcedColors: 'none' });
  await rm(join(fixture, 'PRD/implementation.yaml'));
  await page.waitForFunction(() => document.querySelector('[data-chart="delivery"]')?.textContent.includes('Source unavailable'));
  check(await page.locator('.chart-row').count() === 0, 'Missing planning source does not become zero-valued bars');
  await put('PRD/implementation.yaml', 'items: []\n');
  await put('changelog.yaml', 'entries: []\n');
  await page.waitForFunction(() => document.querySelector('.chart-empty')?.textContent.includes('No dated'));
  check(await page.locator('.date-mark').count() === 0, 'Empty history has no invented data points');
  check((await statusCounts('delivery')).verified === 0, 'Known empty source has zero counts');
  await put('PRD/implementation.yaml', implementation('accepted'));
  await put('changelog.yaml', initialChangelog);
  await page.waitForFunction(() => document.querySelector('#chart-delivery-accepted')?.dataset.count === '1' && document.querySelectorAll('.date-mark').length === 1);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const systemContext = await browser.newContext({ colorScheme: 'dark' });
  const systemPage = await systemContext.newPage();
  await systemPage.goto(origin);
  await systemPage.waitForSelector('.live-charts');
  check(await systemPage.locator('html').getAttribute('data-theme') === 'dark', 'First visit honours a dark system preference');
  await systemPage.emulateMedia({ colorScheme: 'light' });
  await systemPage.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  check(await systemPage.locator('html').getAttribute('data-theme') === 'light', 'System theme changes apply before an explicit choice');
  await systemContext.close();
  const blockedContext = await browser.newContext({ colorScheme: 'dark' });
  await blockedContext.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } }));
  const blockedPage = await blockedContext.newPage();
  await blockedPage.goto(origin);
  await blockedPage.waitForSelector('.live-charts');
  await blockedPage.locator('#theme-toggle').click();
  check(await blockedPage.locator('html').getAttribute('data-theme') === 'light', 'Theme toggle still works when persistent storage is unavailable');
  await blockedContext.close();
}
async function start(repo) {
  const child = spawn(python, [join(root, 'scripts/docs_dashboard.py'), '--root', repo, '--port', '0'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(child);
  let output = '', errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  return await new Promise((resolveURL, reject) => {
    child.on('error', reject);
    child.on('exit', code => reject(new Error(`Source server exited (${code}): ${errors}`)));
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
      if (match) resolveURL(match[0]);
    });
  });
}
async function overflow(page, label) {
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label}: page overflows horizontally`);
}
try {
  await put('PRD/brainstorm.yaml', `items:\n${item('BRN-0001', 'accepted', 'Original idea')}`);
  await put('PRD/prd.yaml', `items:\n${item('REQ-0022', 'accepted', 'First release')}`);
  await put('PRD/architecture.yaml', `items:\n${item('ARC-0001', 'draft', 'Design example')}`);
  await put('PRD/implementation.yaml', implementation('accepted'));
  await put('memory.yaml', 'project: Capsuleer\nactive_tasks:\n- id: example_task\n  status: in_progress\n  outcome: Finish the example\n  acceptance_check: The example passes.\n  blockers: []\n  evidence: []\nopen_questions: []\n');
  await put('decisions.yaml', 'decisions:\n- id: choice\n  title: Keep records in files\n  status: accepted\n  decision: Files remain authoritative.\n');
  await put('patterns.yaml', 'patterns:\n- id: lesson\n  name: Check the source\n  approach: Read the current record.\n');
  await put('changelog.yaml', 'entries:\n- date: 2026-10-30\n  summary: Completed example\n  status: verified\n  verification: [Passed]\n');
  await put('packages/cas/failures.yaml', 'failures: []\n');
  await put('PRD/traceability.yaml', 'files: []\n');
  await put('README.md', '# Example\n\n[Read the guide](PRD/guide.md)\n');
  await put('AGENTS.md', '# Working rules\n');
  await put('CLAUDE.md', '# Tool instructions\n');
  await put('PRD/guide.md', '# A readable guide\n\n- [x] Checked item\n- [ ] Open item\n\n[Root guide](../README.md)\n\n<script>window.injected=true</script>\n\n[Bad link](javascript:alert(1))\n\n| Field | Value |\n| --- | --- |\n| Source | YAML |\n');
  const origin = await start(fixture);
  browser = await chromium.launch({ headless: true, ...(process.env.CAPSULEER_BROWSER ? { executablePath: process.env.CAPSULEER_BROWSER } : process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (assetsRef) {
    for (const name of ['dashboard.js', 'dashboard.css']) {
      const body = execFileSync('git', ['show', `${assetsRef}:docs/dashboard/${name}`], { cwd: root, windowsHide: true });
      await page.route(`**/${name}`, route => route.fulfill({ body, contentType: name.endsWith('.js') ? 'text/javascript' : 'text/css' }));
    }
  }
  await page.goto(origin);
  await page.waitForSelector('.metrics');
  if (positionOnly) {
    await tooltipGeometryChecks(page);
    check(errors.length === 0, `No geometry-check browser exceptions: ${errors.join('; ')}`);
  } else {
  check(await page.title() === 'Capsuleer · Project status', 'Page title names its purpose plainly');
  check(await page.locator('.page-heading p, .page-tag').count() === 0, 'Page headings contain no taglines or decorative badges');
  check(await page.getByRole('heading', { name: 'Plan status', exact: true }).count() === 1, 'The plan section uses a descriptive heading');
  check(!(await page.locator('.compact-list').textContent()).includes('acceptance checks are recorded'), 'Task summaries do not repeat generic filler');
  check((await page.locator('.metric .value').allTextContents()).join('|') === '0 / 1|1 / 2|1|1', 'Counts must exclude accepted and retired implementation');
  if (!readerOnly) await themeAndCharts(page, origin);
  if (!readerOnly) await tooltipGeometryChecks(page);
  if (!readerOnly) await headingHelpChecks(page, origin);
  if (!readerOnly) {
  for (const tab of ['overview', 'plan', 'work', 'verification', 'documents', 'records']) {
    await page.locator(`[data-tab="${tab}"]`).click();
    check(await page.locator(`[data-tab="${tab}"]`).getAttribute('aria-selected') === 'true', `${tab} selected`);
    await overflow(page, `${tab} desktop`);
  }
  await page.locator('[data-tab="plan"]').click();
  await page.locator('#search').fill('Build the example');
  check(await page.locator('details.record').count() === 1, 'Search filters the plan');
  await page.locator('details.record > summary').click();
  await page.waitForSelector('details.record[open] .record-body');
  await put('PRD/implementation.yaml', implementation('implemented'));
  await page.waitForFunction(() => document.querySelector('details.record .badge')?.textContent === 'Implemented');
  check(await page.locator('#search').inputValue() === 'Build the example', 'Live update preserves search');
  check(await page.locator('details.record').getAttribute('open') !== null, 'Live update preserves expansion');
  await page.locator('#search').fill('');
  await page.locator('#filter-status').selectOption('draft');
  check(await page.locator('details.record').count() === 1, 'Status filter uses the source status');
  await page.locator('#filter-status').selectOption('');
  await page.getByRole('button', { name: 'Expand shown', exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('details.record')].every(node => node.open));
  check(await page.locator('details.record[open]').count() === 5, 'Expand shown opens every matching item');
  await page.getByRole('button', { name: 'Collapse shown', exact: true }).click();
  check(await page.locator('details.record[open]').count() === 0, 'Collapse shown closes the items');
  await page.locator('[data-tab="overview"]').click();
  check(await page.locator('.metric .value').first().textContent() === '1 / 1', 'Implemented change marks off delivery');
  await page.getByRole('button', { name: 'Read release requirement' }).click();
  check(await page.locator('details[data-expand="REQ-0022"]').getAttribute('open') !== null, 'Release link opens the source item');
  }
  await page.locator('[data-tab="documents"]').click();
  await page.locator('[data-document="PRD/guide.md"]').click();
  await page.waitForSelector('#reader-content h2');
  check(await page.locator('#reader-content h2').textContent() === 'A readable guide', 'Markdown is readable');
  check(await page.locator('#reader-content table').count() === 1, 'Markdown tables render');
  check(await page.locator('#reader-content script').count() === 0 && await page.evaluate(() => !window.injected), 'Source HTML is inert');
  check(await page.locator('#reader-content a[href^="javascript:"]').count() === 0, 'Script links are refused');
  await page.locator('#reader-content [data-document="README.md"]').click();
  await page.waitForFunction(() => document.querySelector('#reader-path').textContent.startsWith('README.md'));
  await page.waitForSelector('#reader-content [data-document="PRD/guide.md"]');
  await page.locator('#reader-content [data-document="PRD/guide.md"]').click();
  await page.waitForSelector('#reader-content table');
  await put('PRD/guide.md', '# Updated guide\n\nNew contents from disk.\n');
  await page.waitForFunction(() => document.querySelector('#reader-content h2')?.textContent === 'Updated guide');
  await page.keyboard.press('Escape');
  check(!await page.locator('#reader').isVisible(), 'Escape closes the document');
  await page.waitForFunction(() => document.activeElement?.dataset.document === 'PRD/guide.md');
  check(await page.evaluate(() => document.activeElement?.dataset.document === 'PRD/guide.md'), 'Nested document navigation returns focus to its opener');
  if (!readerOnly) {
  await page.locator('[data-tab="overview"]').focus();
  await page.keyboard.press('ArrowDown');
  check(await page.locator('[data-tab="plan"]').getAttribute('aria-selected') === 'true', 'Arrow keys navigate tabs');
  for (const width of [768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ['overview', 'plan', 'work', 'verification', 'documents', 'records']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      await overflow(page, `${tab} at ${width}px`);
      const expand = page.getByRole('button', { name: 'Expand shown', exact: true });
      if (await expand.count()) { await expand.click(); await overflow(page, `${tab} expanded at ${width}px`); }
    }
  }
  await put('memory.yaml', 'active_tasks: [');
  await page.waitForFunction(() => !document.querySelector('#errors').hidden && document.querySelector('#errors').textContent.includes('memory.yaml'));
  check((await page.locator('#errors').textContent()).includes('incomplete'), 'Malformed source is visibly incomplete');
  await put('memory.yaml', 'active_tasks: []\nopen_questions: []\n');
  await page.waitForFunction(() => document.querySelector('#errors').hidden);
  check(errors.length === 0, `No browser exceptions: ${errors.join('; ')}`);
  await page.route('**/api/snapshot', route => route.abort());
  await page.locator('#refresh').click();
  await page.waitForFunction(() => document.querySelector('#sync').textContent.includes('Disconnected'));
  check(await page.locator('#main h1').count() === 1, 'Disconnected view retains last loaded records');
  await page.unroute('**/api/snapshot');
  await page.locator('#refresh').click();
  await page.waitForFunction(() => document.querySelector('#sync').textContent.includes('Up to date'));
  const live = await start(root);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(live);
  await page.waitForSelector('.metrics');
  check(await page.locator('#errors').isHidden(), 'Real repository sources load without errors');
  const chartProblems = await page.evaluate(async () => {
    const source = await (await fetch('/api/snapshot')).json();
    const problems = [];
    for (const [chart, stage] of [['delivery', 'IMP'], ['tests', 'TST']]) {
      const rows = [...document.querySelectorAll(`[data-chart="${chart}"] .chart-row`)];
      const counts = rows.map(row => source.items.filter(item => item.stage === stage && item.status === row.dataset.status && item.status !== 'retired').length);
      const maximum = Math.max(1, ...counts);
      rows.forEach((row, index) => {
        if (Number(row.dataset.count) !== counts[index]) problems.push(`${chart}: source count differs`);
        if (Math.abs(row.querySelector('.chart-bar').getBBox().width - counts[index] / maximum * 100) > .01) problems.push(`${chart}: drawn bar differs`);
      });
      const table = [...document.querySelectorAll(`[data-chart="${chart}"] tbody td`)].map(cell => Number(cell.textContent));
      if (JSON.stringify(table) !== JSON.stringify(counts)) problems.push(`${chart}: data table differs`);
    }
    const marks = [...document.querySelectorAll('[data-chart="completions"] .date-mark')];
    const counts = marks.map(mark => source.collections.entries.filter(entry => entry.status === 'verified' && entry.date === mark.dataset.date).length);
    const maximum = Math.max(1, ...counts);
    marks.forEach((mark, index) => {
      if (Number(mark.dataset.count) !== counts[index]) problems.push('completions: source count differs');
      const bar = mark.querySelector('.chart-bar');
      if (bar && Math.abs(bar.getBBox().height - counts[index] / maximum * 113) > .01) problems.push('completions: drawn bar differs');
    });
    return problems;
  });
  check(chartProblems.length === 0, `Real chart counts, tables and geometry reconcile: ${chartProblems.join('; ')}`);
  await page.screenshot({ path: join(root, 'temp/dashboard-desktop.png'), fullPage: true, animations: 'disabled' });
  await page.screenshot({ path: join(root, 'temp/dashboard-light.png') });
  await page.locator('#theme-toggle').click();
  await page.screenshot({ path: join(root, 'temp/dashboard-dark.png'), animations: 'disabled' });
  for (const tab of ['plan', 'work', 'verification', 'documents', 'records']) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await page.getByRole('button', { name: 'Expand shown', exact: true }).click();
    await overflow(page, `Real ${tab} expanded desktop`);
  }
  await page.locator('[data-tab="plan"]').click();
  await page.locator('#search').fill('IMP-0011');
  await page.getByRole('button', { name: 'Expand shown', exact: true }).click();
  await page.screenshot({ path: join(root, 'temp/dashboard-plan.png'), fullPage: true });
  await page.setViewportSize({ width: 320, height: 900 });
  for (const tab of ['overview', 'plan', 'work', 'verification', 'documents', 'records']) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await overflow(page, `Real ${tab} at 320px`);
    const expand = page.getByRole('button', { name: 'Expand shown', exact: true });
    if (await expand.count()) { await expand.click(); await overflow(page, `Real ${tab} expanded 320px`); }
  }
  await page.locator('[data-tab="overview"]').click();
  await page.screenshot({ path: join(root, 'temp/dashboard-mobile.png'), fullPage: true });
  check(errors.length === 0, `Real records cause no browser exceptions: ${errors.join('; ')}`);
  }
  }
  console.log(`PASS: ${checks} browser assertions${positionOnly ? ' (tooltip geometry)' : readerOnly ? ' (focused reader check)' : '; fixture updates, errors, source security, real records and responsive layouts'}.`);
} finally {
  await browser?.close();
  for (const server of servers) {
    if (server.exitCode === null) { const exit = once(server, 'exit'); server.kill(); await exit; }
  }
  await rm(fixture, { recursive: true, force: true });
}
