// trace: BRN-0042 REQ-0053 ARC-0025 IMP-0029 TST-0037
// Isolated browser acceptance checks. Does not edit the repository's source records.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../app/node_modules/playwright-core/index.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const python = join(root, 'temp/traceability-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
assert(existsSync(python), 'Create the documented traceability validation environment first.');
const fixture = await mkdtemp(join(root, 'temp/dashboard-browser-'));
const servers = [];
let browser;
let checks = 0;
const readerOnly = process.argv.includes('--reader-focus');
const check = (condition, message) => { assert(condition, message); checks++; };
async function put(path, text) {
  await mkdir(resolve(fixture, path, '..'), { recursive: true });
  await writeFile(join(fixture, path), text);
}
function item(id, status, title = `${id} example`) {
  return `- id: ${id}\n  title: '${title}'\n  description: 'A source-linked example with Unicode: café.'\n  status: ${status}\n  revision: 1\n  links: []\n  history: []\n  evidence: []\n`;
}
const implementation = status => `items:\n${item('IMP-0001', status, 'Build the example')}${item('TST-0001', 'verified', 'Verify the example')}${item('IMP-0002', 'retired', 'Retired work')}${item('TST-0002', 'accepted', 'Unverified test')}`;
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.waitForSelector('.metrics');
  check((await page.locator('.metric .value').allTextContents()).join('|') === '0 / 1|1 / 2|1|1', 'Counts must exclude accepted and retired implementation');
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
  await page.screenshot({ path: join(root, 'temp/dashboard-desktop.png'), fullPage: true });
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
  console.log(`PASS: ${checks} browser assertions${readerOnly ? ' (focused reader check)' : '; fixture updates, errors, source security, real records and responsive layouts'}.`);
} finally {
  await browser?.close();
  for (const server of servers) {
    if (server.exitCode === null) { const exit = once(server, 'exit'); server.kill(); await exit; }
  }
  await rm(fixture, { recursive: true, force: true });
}
