// SPDX-License-Identifier: MIT
// The docs site (review 21, A3 and rulings Q9 and Q15). The guides stay in docs/ and are read where they are.
// `pnpm --filter site build` runs scripts/prepare.mjs first, which writes the changelog page, the start page and
// .vitepress/generated/ (tokens and site.json) that this file reads.
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type DefaultTheme } from "vitepress";
import { githubSlug } from "../../scripts/check-links.mjs";

type Code = { bg: string; text: string; key: string; string: string; number: string; literal: string; punct: string; comment: string };
type SiteData = { version: string; release: boolean; accent: string; onAccent: string; code: { light: Code; dark: Code } };

// The pages are compiled from docs/, outside this package, and pnpm keeps Vue private to VitePress, so an import of
// vue or vue/server-renderer from a page cannot be found by walking up from docs/. Point it at the Vue VitePress
// itself installed: no second copy, and no dependency of this package's own.
const vueFolder = dirname(createRequire(createRequire(import.meta.url).resolve("vitepress")).resolve("vue/package.json"));

const data: SiteData = JSON.parse(readFileSync(fileURLToPath(new URL("./generated/site.json", import.meta.url)), "utf8"));

// The highlighter's colours are the product's code tokens (--evo-color-code-*), the same ones its components use.
function codeTheme(name: string, type: "light" | "dark", c: Code) {
  return {
    name,
    type,
    colors: { "editor.background": c.bg, "editor.foreground": c.text },
    tokenColors: [
      { settings: { foreground: c.text } },
      { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: c.comment, fontStyle: "italic" } },
      { scope: ["string", "string.template", "punctuation.definition.string", "markup.inline.raw"], settings: { foreground: c.string } },
      { scope: ["constant.numeric"], settings: { foreground: c.number } },
      {
        scope: ["constant.language", "constant.character", "support.constant", "keyword", "storage", "storage.type", "storage.modifier", "keyword.control", "keyword.operator.new", "keyword.operator.expression"],
        settings: { foreground: c.literal },
      },
      {
        scope: ["entity.name.function", "support.function", "meta.function-call entity.name.function", "entity.name.tag", "support.type.property-name", "meta.object-literal.key", "variable.other.property", "meta.property-name", "entity.other.attribute-name"],
        settings: { foreground: c.key },
      },
      { scope: ["entity.name.type", "entity.name.class", "support.type", "support.class", "entity.other.inherited-class"], settings: { foreground: c.number } },
      { scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: c.punct } },
      { scope: ["markup.heading", "markup.bold"], settings: { fontStyle: "bold" } },
      { scope: ["markup.deleted"], settings: { foreground: c.number } },
      { scope: ["markup.inserted"], settings: { foreground: c.string } },
    ],
  };
}

const page = (text: string, link: string): DefaultTheme.SidebarItem => ({ text, link });

// A3's groups, built from the guides that exist. The Start group holds the quickstart of each stack (A4).
const sidebar: DefaultTheme.SidebarItem[] = [
  {
    text: "Start",
    items: [
      page("Quickstart: TanStack Start with the server", "/quickstart/tanstack-server"),
      page("Quickstart: TanStack Start with Convex", "/quickstart/tanstack-convex"),
      page("Quickstart: Next.js with the server", "/quickstart/nextjs-server"),
      page("Supported versions", "/supported-versions"),
      page("Register a GitHub OAuth app", "/github-oauth-app"),
    ],
  },
  {
    text: "Guides by stack",
    items: [
      page("TanStack Start", "/tanstack-start"),
      page("Convex", "/convex"),
      page("Standalone server", "/server"),
      page("React components and hooks", "/react"),
      page("The proxy and the client address", "/proxy-and-client-address"),
      page("Handler mounts", "/handler-mounts"),
    ],
  },
  {
    text: "Features",
    items: [
      page("Sign-in providers", "/providers"),
      page("Email and password", "/email-password"),
      page("Email codes and links", "/email"),
      page("Passkeys", "/passkeys"),
      page("Two-step sign-in", "/second-factor"),
      page("Organisations", "/organizations"),
      page("Shared sign-in server", "/hub"),
    ],
  },
  {
    text: "Operating",
    items: [page("Rotating secrets", "/rotating-secrets"), page("Upgrading", "/upgrading"), page("Troubleshooting", "/troubleshooting"), page("Security model", "/security-model")],
  },
  {
    text: "Reference",
    items: [
      page("Configuration", "/configuration"),
      page("Configuration reference", "/reference/configuration"),
      page("Error codes", "/reference/errors"),
      page("Command line", "/command-line"),
      page("Server API and hooks", "/server-api"),
    ],
  },
  { text: "Changelog", items: [page("Changelog", "/changelog")] },
];

// The site is served under the path of the docs address in scripts/release-settings.json ("/" when there is none), so a
// plain `pnpm --filter site build` is built for the live address and needs no --base flag.
const docsUrl: string | null = JSON.parse(readFileSync(fileURLToPath(new URL("../../scripts/release-settings.json", import.meta.url)), "utf8")).docsUrl;
const base = docsUrl ? `${new URL(docsUrl).pathname.replace(/\/+$/, "")}/` : "/";

export default defineConfig({
  base,
  srcDir: "../docs",
  // The spikes are internal measurement notes (ruling Q9): no page, no search entry, at any address.
  srcExclude: ["spikes/**"],
  outDir: "./.vitepress/dist",
  cacheDir: "./.vitepress/cache",
  lang: "en-GB",
  title: "Evo Auth",
  description: "Self-hosted sign-in for web apps: guides and reference.",
  appearance: true,
  // A dead link between pages fails the build. Kept on: never set ignoreDeadLinks.
  head: [
    ["meta", { name: "color-scheme", content: "light dark" }],
    // The nav's mark as the tab icon, inline, so the site asks no server for a favicon.
    [
      "link",
      {
        rel: "icon",
        type: "image/svg+xml",
        href: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22"><rect width="22" height="22" rx="6" fill="${data.accent}"/><path d="M6 6h10v2H6zm0 4h7v2H6zm0 4h10v2H6z" fill="${data.onAccent}"/></svg>`)}`,
      },
    ],
  ],
  vite: { resolve: { alias: { vue: vueFolder } } },
  // A guide may link a file that is not a page (supported-versions.md links tested-versions.json). VitePress copies
  // only pages, so every other file under docs/, the spikes left out, goes into the output at the same path.
  buildEnd(site) {
    const copy = (folder: string) => {
      for (const entry of readdirSync(join(site.srcDir, folder), { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) {
          if (path !== "spikes" && path !== "public") copy(path);
        } else if (!entry.name.endsWith(".md")) {
          mkdirSync(join(site.outDir, folder), { recursive: true });
          copyFileSync(join(site.srcDir, path), join(site.outDir, path));
        }
      }
    };
    copy("");
  },
  markdown: {
    // GitHub's slug rule, shared with `pnpm check:links`, so server.md#8-upgrading works here and on GitHub alike.
    anchor: { slugify: githubSlug },
    theme: { light: codeTheme("evo-light", "light", data.code.light), dark: codeTheme("evo-dark", "dark", data.code.dark) },
  },
  themeConfig: {
    siteTitle: "Evo Auth",
    nav: [{ text: `Version ${data.version}`, link: "/changelog" }],
    sidebar,
    outline: { level: [2, 3], label: "On this page" },
    docFooter: { prev: "Previous", next: "Next" },
    // Local search: an index built into the site and searched in the browser. No hosted service.
    search: {
      provider: "local",
      options: {
        detailedView: false,
        translations: {
          button: { buttonText: "Search the guides", buttonAriaLabel: "Search the guides" },
          modal: {
            displayDetails: "Show matching lines",
            resetButtonTitle: "Clear the search",
            backButtonTitle: "Close search",
            noResultsText: "No page mentions",
            footer: { selectText: "to open", navigateText: "to move", closeText: "to close" },
          },
        },
      },
    },
    darkModeSwitchLabel: "Appearance",
    lightModeSwitchTitle: "Use the light theme",
    darkModeSwitchTitle: "Use the dark theme",
    sidebarMenuLabel: "Guides",
    returnToTopLabel: "Back to top",
    externalLinkIcon: true,
    evo: { version: data.version, release: data.release },
  } as DefaultTheme.Config & { evo: { version: string; release: boolean } },
});
