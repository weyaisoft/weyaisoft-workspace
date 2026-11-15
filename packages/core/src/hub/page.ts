// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0029 REQ-0113 ARC-0051 ARC-0055 IMP-0070
// The hub's two pages (ARC-0055, REQ-0113), rendered by core as plain HTML documents with no script: the sign-in page
// shown at authorize when the hub has more than one way in (its providers, and the passkey when passkeys are on) and
// the person has no hub session, and the refused-site
// page shown for a refusal found before the redirect is validated. Both follow the approved mockup
// PRD/mockups/REQ-0113.html on the product's tokens (packages/react/src/styles.css), light by default and dark under
// prefers-color-scheme.
//
// What the sign-in page writes comes from two places only: the hub's own config (its origin, the providers' labels and
// icons) and
// the authorize request's values after the client rule and the parameter checks accepted them (the client's origin, the
// links, among them the passkey link to the hub's own signInUrl). It never shows a name, logo, colour or text the requesting site supplied. Every value is HTML-escaped where it
// is written. The refused-site page is a constant for a given hub: it quotes nothing of the request.
//
// The stylesheet is one fixed string, so the page's policy allows exactly it by its SHA-256 and nothing else:
// default-src 'none', no script, no font, no form, no base URL, and frame-ancestors 'none'; images only from data:
// addresses, for the page's own icon and the providers' icons, which are written into the page (a browser that asks for /favicon.ico when a page
// names no icon would otherwise have that request refused by the policy, and report it). The route sends the policy in
// the Content-Security-Policy header; the fetch handler keeps it because it holds frame-ancestors 'none'.

import { base64urlEncode, sha256 } from "../crypto/index.js";
import type { ProviderIcon } from "../providers/types.js";

/**
 * One provider button: the provider's label and tile picture from the hub's config, and the link to its start. The
 * picture is a data: URI validateConfig accepted, written only as an <img> source.
 */
export interface HubPageProvider {
  readonly label: string;
  readonly href: string;
  readonly icon?: ProviderIcon | undefined;
}

/**
 * What the sign-in page shows: the hub's publicUrl, the client's validated origin, the provider links, the passkey link
 * when passkeys are on, and Cancel.
 */
export interface ChooserPageInput {
  readonly publicUrl: string;
  readonly clientId: string;
  readonly providers: readonly HubPageProvider[];
  /** Where "Sign in with a passkey" goes: the hub's signInUrl with the way back to authorize. Absent: no such link. */
  readonly passkeyHref?: string | undefined;
  readonly cancelHref: string;
}

/** The two loopback hosts a client may use plain http on: a site on this computer. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/** Writes text into HTML, as element content or a quoted attribute value. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** The page's stylesheet: the mockup's, with the tokens it uses under their product names. */
export const HUB_PAGE_STYLE = `
:root {
  color-scheme: light;
  --evo-color-neutral-0: #ffffff;
  --evo-color-neutral-50: #f7f6f4;
  --evo-color-neutral-75: #f3f2ef;
  --evo-color-neutral-100: #eeede9;
  --evo-color-neutral-200: #e6e4df;
  --evo-color-neutral-600: #5f5d57;
  --evo-color-neutral-900: #1b1a18;
  --evo-color-bg: var(--evo-color-neutral-0);
  --evo-color-bg-subtle: var(--evo-color-neutral-50);
  --evo-color-bg-hover: #f8f7f4;
  --evo-color-bg-pressed: var(--evo-color-neutral-100);
  --evo-color-canvas: var(--evo-color-neutral-75);
  --evo-color-text: var(--evo-color-neutral-900);
  --evo-color-text-muted: var(--evo-color-neutral-600);
  --evo-color-text-subtle: #6b6963;
  --evo-color-border: #8e8d88;
  --evo-color-border-subtle: var(--evo-color-neutral-200);
  --evo-color-border-strong: #82817b;
  --evo-color-accent-subtle: #eef1fd;
  --evo-color-focus-ring: #7c8ad4;
  --evo-color-danger: #b42318;
  --evo-color-danger-subtle: #fdeeed;
  --evo-color-danger-border: #f3c4c0;
  --evo-color-info: #0b6488;
  --evo-color-info-subtle: #e8f4f9;
  --evo-color-info-border: #b8dbea;
  --evo-color-tile-ink: #24292f;
  --evo-color-tile-amber: #a35f08;
  --evo-color-tile-teal: #0f7a70;
  --evo-color-on-tile: #ffffff;
  --evo-color-page-glow: #ffffff;
  --evo-shadow-xs: 0 1px 2px rgba(27, 26, 24, 0.05);
  --evo-shadow-sm: 0 1px 2px rgba(27, 26, 24, 0.04), 0 2px 8px -2px rgba(27, 26, 24, 0.06);
  --evo-shadow-lg: 0 2px 6px rgba(27, 26, 24, 0.06), 0 28px 56px -14px rgba(27, 26, 24, 0.26);
  --evo-shadow-inset: inset 0 1px 0 rgba(255, 255, 255, 0.14);
  --evo-focus-ring: 0 0 0 2px var(--evo-color-bg), 0 0 0 4px var(--evo-color-focus-ring);
  --evo-radius-xs: 4px;
  --evo-radius-sm: 6px;
  --evo-radius-control: 8px;
  --evo-radius-md: 10px;
  --evo-radius-lg: 14px;
  --evo-radius-full: 999px;
  --evo-space-1: 4px;
  --evo-space-2: 8px;
  --evo-space-3: 12px;
  --evo-space-4: 16px;
  --evo-space-5: 24px;
  --evo-space-6: 32px;
  --evo-space-8: 48px;
  --evo-font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  --evo-font-family-display: "Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  --evo-font-family-mono: "Cascadia Mono", "Cascadia Code", ui-monospace, "SF Mono", Consolas, monospace;
  --evo-font-size-xs: 12px;
  --evo-font-size-sm: 13px;
  --evo-font-size-md: 14px;
  --evo-font-size-xl: 20px;
  --evo-font-weight-normal: 400;
  --evo-font-weight-medium: 500;
  --evo-font-weight-bold: 600;
  --evo-font-line-height: 1.45;
  --evo-duration: 140ms;
  --evo-ease: cubic-bezier(.2, .7, .3, 1);
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --evo-color-neutral-0: #1a1917;
    --evo-color-neutral-50: #201f1d;
    --evo-color-neutral-75: #121110;
    --evo-color-neutral-100: #262522;
    --evo-color-neutral-200: #2e2d2a;
    --evo-color-neutral-600: #aaa8a0;
    --evo-color-neutral-900: #efeee9;
    --evo-color-bg-hover: #201f1c;
    --evo-color-text-subtle: #8f8d86;
    --evo-color-border: #6c6a67;
    --evo-color-border-subtle: #2b2a27;
    --evo-color-border-strong: #797772;
    --evo-color-accent-subtle: #1c2040;
    --evo-color-focus-ring: #6069a2;
    --evo-color-danger: #ff8d86;
    --evo-color-danger-subtle: #2b1615;
    --evo-color-danger-border: #5a2826;
    --evo-color-info: #72c6ea;
    --evo-color-info-subtle: #10232d;
    --evo-color-info-border: #1f4558;
    --evo-color-tile-ink: #f0efe9;
    --evo-color-tile-amber: #e39a36;
    --evo-color-tile-teal: #2aa696;
    --evo-color-on-tile: #141312;
    --evo-color-page-glow: #1f1e1b;
    --evo-shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.4);
    --evo-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.03);
    --evo-shadow-lg: 0 2px 8px rgba(0, 0, 0, 0.5), 0 32px 64px -12px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.05);
    --evo-shadow-inset: inset 0 1px 0 rgba(255, 255, 255, 0.10);
  }
}
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0; background: var(--evo-color-canvas); color: var(--evo-color-text);
  font-family: var(--evo-font-family); font-size: var(--evo-font-size-md); line-height: var(--evo-font-line-height);
  -webkit-font-smoothing: antialiased;
}
h1, p, ul { margin: 0; }
ul { padding: 0; list-style: none; }
a { color: inherit; text-decoration: none; }
code { font-family: var(--evo-font-family-mono); }
.i { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.hub {
  min-height: 100vh;
  display: grid; grid-template-rows: 1fr auto;
  background:
    radial-gradient(640px 420px at 50% 44%, color-mix(in srgb, var(--evo-color-accent-subtle) 80%, transparent), transparent 72%),
    radial-gradient(1100px 620px at 50% -12%, var(--evo-color-page-glow), transparent 70%),
    var(--evo-color-canvas);
  position: relative; isolation: isolate;
}
.hub::before {
  content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  background: repeating-radial-gradient(circle at 50% 44%, transparent 0 47px, var(--evo-color-border-subtle) 47px 48px);
  -webkit-mask-image: radial-gradient(560px 440px at 50% 44%, #000 20%, transparent 100%);
  mask-image: radial-gradient(560px 440px at 50% 44%, #000 20%, transparent 100%);
  opacity: .7;
}
.hub-main { display: grid; place-items: center; padding: var(--evo-space-8) var(--evo-space-5) var(--evo-space-6); }
.hub-col { width: 400px; }
.lockup { display: flex; align-items: center; justify-content: center; gap: 10px; margin-bottom: var(--evo-space-5); }
.mark {
  width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; flex: none;
  background: var(--evo-color-neutral-900); color: var(--evo-color-neutral-0);
  box-shadow: var(--evo-shadow-sm), var(--evo-shadow-inset);
}
.mark .i { width: 18px; height: 18px; stroke-width: 1.75; }
.lockup-host { font-family: var(--evo-font-family-mono); font-size: var(--evo-font-size-sm); font-weight: var(--evo-font-weight-medium); color: var(--evo-color-text-muted); letter-spacing: -0.01em; }
.card {
  background: var(--evo-color-bg); border: 1px solid var(--evo-color-border-subtle); border-radius: var(--evo-radius-lg);
  box-shadow: var(--evo-shadow-lg); overflow: hidden;
}
.card-body { padding: var(--evo-space-6); }
.title {
  font-family: var(--evo-font-family-display); font-size: var(--evo-font-size-xl); font-weight: var(--evo-font-weight-bold);
  line-height: 28px; letter-spacing: -0.01em;
}
.origin {
  margin-top: var(--evo-space-3); display: flex; align-items: flex-start; gap: var(--evo-space-3);
  padding: 10px var(--evo-space-3) 10px 10px;
  background: var(--evo-color-bg-subtle); border: 1px solid var(--evo-color-border-subtle); border-radius: var(--evo-radius-md);
}
.origin-icon {
  width: 28px; height: 28px; flex: none; display: grid; place-items: center; border-radius: var(--evo-radius-sm);
  background: var(--evo-color-bg); border: 1px solid var(--evo-color-border-subtle); color: var(--evo-color-text-muted);
  box-shadow: var(--evo-shadow-xs);
}
.origin-text {
  flex: 1 1 auto; min-width: 0; padding-top: 2px;
  font-family: var(--evo-font-family-mono); font-size: 15px; line-height: 22px; font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.origin-scheme { color: var(--evo-color-text-subtle); font-weight: var(--evo-font-weight-normal); }
.origin-host, .origin-port { color: var(--evo-color-text); font-weight: var(--evo-font-weight-bold); }
.origin-tag {
  margin: 6px 0 2px; width: fit-content; height: 22px; display: flex; align-items: center; gap: 5px; padding: 0 8px;
  border: 1px solid var(--evo-color-info-border); border-radius: var(--evo-radius-full); background: var(--evo-color-info-subtle);
  color: var(--evo-color-info); font-family: var(--evo-font-family); font-size: var(--evo-font-size-xs); font-weight: var(--evo-font-weight-medium); line-height: 1; white-space: nowrap;
}
.origin-local .origin-icon { color: var(--evo-color-info); border-color: var(--evo-color-info-border); background: var(--evo-color-info-subtle); }
.providers { margin-top: var(--evo-space-5); display: grid; gap: var(--evo-space-2); }
.pbtn {
  width: 100%; min-height: 40px; display: flex; align-items: center; gap: var(--evo-space-3); padding: var(--evo-space-1) var(--evo-space-3);
  border: 1px solid var(--evo-color-border); border-radius: var(--evo-radius-control); background: var(--evo-color-bg);
  box-shadow: var(--evo-shadow-xs); color: var(--evo-color-text); font-size: var(--evo-font-size-md); font-weight: var(--evo-font-weight-medium);
  transition: background-color var(--evo-duration) var(--evo-ease), border-color var(--evo-duration) var(--evo-ease), box-shadow var(--evo-duration) var(--evo-ease);
}
.pbtn > span:not(.ptile) { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.pbtn .chev { width: 14px; height: 14px; color: var(--evo-color-text-subtle); transition: transform var(--evo-duration) var(--evo-ease), color var(--evo-duration) var(--evo-ease); }
.pbtn:hover { background: var(--evo-color-bg-hover); border-color: var(--evo-color-border-strong); }
.pbtn:hover .chev { color: var(--evo-color-text); transform: translateX(2px); }
.pbtn:focus-visible { outline: none; box-shadow: var(--evo-focus-ring); }
.ptile {
  width: 20px; height: 20px; flex: none; border-radius: var(--evo-radius-sm); display: inline-grid; place-items: center;
  color: var(--evo-color-on-tile); font-size: 11px; font-weight: var(--evo-font-weight-bold); line-height: 1;
}
.t1 { background: var(--evo-color-tile-ink); }
.t2 { background: var(--evo-color-tile-amber); }
.t3 { background: var(--evo-color-tile-teal); }
.tpk { background: var(--evo-color-bg); color: var(--evo-color-text); box-shadow: inset 0 0 0 1.25px var(--evo-color-border-strong); }
.plogo > img { grid-area: 1 / 1; display: block; width: 100%; height: 100%; object-fit: contain; }
.pmark { background: var(--evo-color-bg); box-shadow: inset 0 0 0 1.25px var(--evo-color-border-strong); }
.pmark > img { width: 1em; height: 1em; }
.psquare { position: relative; overflow: hidden; }
.psquare > img { position: absolute; top: -13.6364%; left: -13.6364%; width: 127.2727%; height: 127.2727%; max-width: none; }
.psquare::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1.25px var(--evo-color-border-strong); }
.plogo > .pdark { display: none; }
@media (prefers-color-scheme: dark) {
  .plogo > .plight:not(:only-child) { display: none; }
  .plogo > .pdark { display: block; }
}
.tpk .i { width: 14px; height: 14px; stroke-width: 1.6; }
.cancel {
  margin-top: var(--evo-space-4); display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 6px 0 2px; margin-left: -2px;
  border-radius: var(--evo-radius-sm); color: var(--evo-color-text-muted); font-size: var(--evo-font-size-sm);
  transition: color var(--evo-duration) var(--evo-ease), background-color var(--evo-duration) var(--evo-ease);
}
.cancel .i { width: 14px; height: 14px; }
.cancel:hover { color: var(--evo-color-text); background: var(--evo-color-bg-pressed); }
.cancel:focus-visible { outline: none; box-shadow: var(--evo-focus-ring); }
.card-foot {
  display: flex; gap: 10px; align-items: flex-start; padding: 14px var(--evo-space-6) 16px;
  background: var(--evo-color-bg-subtle); border-top: 1px solid var(--evo-color-border-subtle);
  font-size: var(--evo-font-size-xs); line-height: 18px; color: var(--evo-color-text-muted);
}
.card-foot .i { width: 14px; height: 14px; margin-top: 2px; color: var(--evo-color-text-subtle); }
.refused-head { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: var(--evo-space-3); align-items: start; }
.refused-icon { width: 20px; height: 20px; margin-top: 4px; color: var(--evo-color-danger); }
.lede { margin-top: var(--evo-space-1); color: var(--evo-color-text-muted); font-size: var(--evo-font-size-md); }
.refusal {
  margin-top: var(--evo-space-5); padding: var(--evo-space-3) var(--evo-space-4);
  background: var(--evo-color-danger-subtle); border: 1px solid var(--evo-color-danger-border); border-radius: var(--evo-radius-md);
  color: var(--evo-color-text); font-size: var(--evo-font-size-sm); line-height: 20px;
}
.refusal strong { display: block; color: var(--evo-color-danger); font-weight: var(--evo-font-weight-bold); margin-bottom: 2px; }
.refused-foot { align-items: center; gap: var(--evo-space-2); }
.refused-foot code { font-size: var(--evo-font-size-xs); color: var(--evo-color-text-muted); padding: 1px 6px; border: 1px solid var(--evo-color-border-subtle); border-radius: var(--evo-radius-xs); background: var(--evo-color-bg); }
.hub-foot {
  display: flex; justify-content: center; align-items: center; gap: var(--evo-space-3);
  padding: var(--evo-space-5) var(--evo-space-5) var(--evo-space-6);
  font-size: var(--evo-font-size-xs); color: var(--evo-color-text-subtle);
}
.hub-foot .sep { width: 1px; height: 12px; background: var(--evo-color-border-subtle); }
.hub-foot code { font-size: var(--evo-font-size-xs); }
@media (prefers-reduced-motion: reduce) {
  .pbtn, .pbtn .chev, .cancel { transition: none; }
  .pbtn:hover .chev { transform: none; }
}
`;

let policy: Promise<string> | undefined;

/**
 * The pages' Content-Security-Policy: nothing loads but the one stylesheet, allowed by its SHA-256 (standard base64, as
 * a CSP hash source is written), and no site may frame them.
 */
export function hubPagePolicy(): Promise<string> {
  policy ??= sha256(HUB_PAGE_STYLE).then((digest) => {
    const base64 = base64urlEncode(digest).replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    return `default-src 'none'; style-src 'sha256-${padded}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  });
  return policy;
}

/**
 * The page's icon: the product's mark (the lockup's dark tile with its light stroke) as an SVG in a data: address, so
 * the browser asks the network for no icon.
 */
const PAGE_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="#1b1a18"/>' +
    '<g fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"><path d="M4 8.25h8"/><path d="M12 8.25a4 4 0 1 0-1.25 2.9"/></g></svg>',
)}`;

/** One 16 px icon, drawn as the mockup draws it, hidden from assistive technology. */
function icon(className: string, body: string): string {
  return `<svg class="${className}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${body}</svg>`;
}

const ICON = Object.freeze({
  evo: '<path d="M4 8.25h8"/><path d="M12 8.25a4 4 0 1 0-1.25 2.9"/>',
  chevronRight: '<path d="M6.25 3.75 10.5 8l-4.25 4.25"/>',
  chevronLeft: '<path d="M9.75 3.75 5.5 8l4.25 4.25"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2"/>',
  laptop: '<rect x="2.75" y="3.25" width="10.5" height="7" rx="1.25"/><path d="M1.25 12.75h13.5"/>',
  ban: '<circle cx="8" cy="8" r="5.75"/><path d="M3.95 3.95l8.1 8.1"/>',
  user: '<circle cx="8" cy="5.25" r="2.75"/><path d="M2.75 13.75a5.25 5.25 0 0 1 10.5 0"/>',
  passkey:
    '<circle cx="6.25" cy="5.25" r="2.75"/><path d="M1.75 13.75a4.5 4.5 0 0 1 7.5-3.35"/><circle cx="12" cy="8.25" r="1.85"/><path d="M12 10.1v4.15"/><path d="M12 12.6h1.4"/>',
});

/** The document around a card: the title naming the hub's origin, the stylesheet, the hub's mark and its footer. */
function pageDocument(publicUrl: string, title: string, card: string): string {
  const hub = new URL(publicUrl);
  const host = escapeHtml(hub.host);
  return [
    "<!doctype html>",
    '<html lang="en-GB">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<link rel="icon" href="${escapeHtml(PAGE_ICON)}">`,
    `<title>${escapeHtml(title)} · ${escapeHtml(hub.origin)}</title>`,
    `<style>${HUB_PAGE_STYLE}</style>`,
    "</head>",
    "<body>",
    '<div class="hub">',
    '<main class="hub-main"><div class="hub-col">',
    `<div class="lockup"><span class="mark">${icon("i", ICON.evo)}</span><span class="lockup-host">${host}</span></div>`,
    card,
    "</div></main>",
    `<footer class="hub-foot"><code>${host}</code><span class="sep"></span><span>Sign-in by Evo Auth</span></footer>`,
    "</div>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * The client's origin as the page writes it: the scheme quiet, the host and port strong, a line-break opportunity after
 * each dot of the host so a long one wraps at a label and is never cut short. The text is the origin exactly; a site on
 * this computer (http on localhost or 127.0.0.1) is marked as one.
 */
function originLine(clientId: string): string {
  const url = new URL(clientId);
  const local = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  const host = url.hostname.split(".").map(escapeHtml).join(".<wbr>");
  const port = url.port === "" ? "" : `<span class="origin-scheme">:</span><span class="origin-port">${escapeHtml(url.port)}</span>`;
  const tag = local ? '<span class="origin-tag">This computer</span>' : "";
  return [
    `<p class="origin${local ? " origin-local" : ""}">`,
    `<span class="origin-icon">${icon("i", local ? ICON.laptop : ICON.lock)}</span>`,
    `<span class="origin-text"><span class="origin-scheme">${escapeHtml(url.protocol)}//</span><span class="origin-host">${host}</span>${port}${tag}</span>`,
    "</p>",
  ].join("");
}

/** A provider tile's glyph: the first character of the label, upper-cased, as the sign-in card draws it. */
function tileGlyph(label: string): string {
  return ([...label.trim()][0] ?? "").toLocaleUpperCase();
}

/**
 * A provider's tile: its icon when it has one, as one <img> per theme with an empty alt (the label beside it is the
 * name) and the stylesheet showing the one prefers-color-scheme picks; otherwise its glyph on its colour. Each URI is
 * HTML-escaped into a quoted src attribute and nowhere else.
 */
function providerTile(provider: HubPageProvider, index: number): string {
  const { icon } = provider;
  if (icon === undefined) {
    return `<span class="ptile t${(index % 3) + 1}" aria-hidden="true">${escapeHtml(tileGlyph(provider.label))}</span>`;
  }
  const dark = icon.dark === undefined ? "" : `<img class="pdark" src="${escapeHtml(icon.dark)}" alt="">`;
  // Equal weight (review 14 section 15.5): a PNG is a whole tile and fills it; an SVG is a mark, drawn at a letter's size
  // on a plain tile. The light picture's type decides, except for an icon whose shape is "square", such as Apple's, which
  // draws its own square: the tile masks it to its corner radius and outlines it (review 15 section 5).
  const kind = icon.shape === "square" ? "plogo psquare" : icon.light.startsWith("data:image/png") ? "plogo" : "plogo pmark";
  return `<span class="ptile ${kind}" aria-hidden="true"><img class="plight" src="${escapeHtml(icon.light)}" alt="">${dark}</span>`;
}

/**
 * The sign-in page (ARC-0055): the hub's mark and origin, the requesting site's validated origin, one link per provider
 * in configured order to that provider's start with the authorize request as its redirect; when passkeys are on,
 * "Sign in with a passkey" to the hub's signInUrl with the same redirect, after the providers as the sign-in card places
 * its passkey button (REQ-0135); Cancel back to the site with error=access_denied and the state; and the one line of
 * explanation.
 */
export async function chooserPage(input: ChooserPageInput): Promise<string> {
  const buttons = input.providers.map((provider, index) =>
    [
      `<li><a class="pbtn" href="${escapeHtml(provider.href)}">`,
      providerTile(provider, index),
      `<span>Continue with ${escapeHtml(provider.label)}</span>`,
      icon("i chev", ICON.chevronRight),
      "</a></li>",
    ].join(""),
  );
  if (input.passkeyHref !== undefined) {
    buttons.push(
      [
        `<li><a class="pbtn" href="${escapeHtml(input.passkeyHref)}">`,
        `<span class="ptile tpk" aria-hidden="true">${icon("i", ICON.passkey)}</span>`,
        "<span>Sign in with a passkey</span>",
        icon("i chev", ICON.chevronRight),
        "</a></li>",
      ].join(""),
    );
  }
  const card = [
    '<section class="card" aria-labelledby="title">',
    '<div class="card-body">',
    '<h1 class="title" id="title">Sign in to continue to</h1>',
    originLine(input.clientId),
    `<ul class="providers">${buttons.join("")}</ul>`,
    `<a class="cancel" href="${escapeHtml(input.cancelHref)}">${icon("i", ICON.chevronLeft)}Cancel and go back</a>`,
    "</div>",
    `<p class="card-foot">${icon("i", ICON.user)}<span>You are signing in through this shared sign-in page. The site above receives your name, login, picture and email.</span></p>`,
    "</section>",
  ].join("\n");
  return pageDocument(input.publicUrl, "Sign in", card);
}

/**
 * The refused-site page (ARC-0055, ARC-0051): sign-in refused, with the error code invalid_request, no button, no link
 * back and nothing of the request. It depends on the hub's publicUrl only.
 */
export async function refusedPage(publicUrl: string): Promise<string> {
  const card = [
    '<section class="card" aria-labelledby="title">',
    '<div class="card-body">',
    '<div class="refused-head">',
    icon("i refused-icon", ICON.ban),
    '<div><h1 class="title" id="title">Sign-in refused</h1>',
    '<p class="lede">This sign-in page can’t be used from the site you came from.</p></div>',
    "</div>",
    '<div class="refusal" role="alert"><strong>Trying again will not help</strong>The site that sent you here is not on this server’s list of allowed sites, or its request was not valid. Going back and trying again ends on this page.</div>',
    "</div>",
    '<div class="card-foot refused-foot"><span>Error code</span><code>invalid_request</code></div>',
    "</section>",
  ].join("\n");
  return pageDocument(publicUrl, "Sign-in refused", card);
}
