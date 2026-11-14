// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// TST-0091 over the files: @evo-auth/react's main entry and its convex entry do not reach packages/react/src/admin, by
// following every import from them; the admin entry exports AdminPanel alone; and the contrast calculation of the
// stylesheet's default tokens passes for the colours the admin rules use, the soft danger button's outline included.
// @vitest-environment node

import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const SRC = join(PACKAGE, "src");

/** Every source file a module reaches through relative imports and re-exports, the module included. */
export function reached(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:import|export)\s[^;]*?from\s+["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)|import\s+["'](\.[^"']+)["']/g)) {
      const target = (match[1] ?? match[2] ?? match[3]) as string;
      const base = resolve(dirname(file), target);
      const candidates = [base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), base];
      const found = candidates.find((candidate) => {
        try {
          readFileSync(candidate);
          return true;
        } catch {
          return false;
        }
      });
      if (found === undefined) throw new Error(`${relative(SRC, file)} imports ${target}, which does not resolve`);
      queue.push(found);
    }
  }
  return seen;
}

const under = (files: Set<string>, folder: string): string[] => [...files].map((file) => relative(SRC, file).replaceAll("\\", "/")).filter((name) => name.startsWith(`${folder}/`));

describe("the entries", () => {
  it("the main entry does not reach packages/react/src/admin", () => {
    const files = reached(join(SRC, "index.ts"));
    expect(files.size).toBeGreaterThan(20);
    expect(under(files, "components").length).toBeGreaterThan(5);
    expect(under(files, "admin")).toEqual([]);
  });

  it("the convex entry does not reach packages/react/src/admin", () => {
    expect(under(reached(join(SRC, "convex", "index.ts")), "admin")).toEqual([]);
  });

  it("the walk finds the admin folder from the admin entry, so the check above can fail", () => {
    expect(under(reached(join(SRC, "admin", "index.ts")), "admin")).toContain("admin/panel.tsx");
  });

  it("the admin entry exports AdminPanel and nothing else at run time", async () => {
    const admin = await import("../../src/admin/index.js");
    expect(Object.keys(admin)).toEqual(["AdminPanel"]);
    expect(typeof admin.AdminPanel).toBe("function");
  });

  it("package.json maps ./admin to dist/admin, types first", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { exports: Record<string, unknown> };
    expect(manifest.exports["./admin"]).toEqual({ types: "./dist/admin/index.d.ts", default: "./dist/admin/index.js" });
  });
});

// ---- contrast ---------------------------------------------------------------------------------------------------------

const CSS = readFileSync(join(SRC, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function block(selector: string, media: string | null): Map<string, string> {
  const scope = media === null ? CSS : (CSS.split(media)[1] as string);
  const start = scope.indexOf(`${selector} {`);
  expect(start, `${media ?? ""} ${selector}`).toBeGreaterThanOrEqual(0);
  const body = scope.slice(start + selector.length + 2, scope.indexOf("}", start));
  return new Map(
    body
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith("--evo-color-"))
      .map((part) => [part.slice(0, part.indexOf(":")).trim(), part.slice(part.indexOf(":") + 1).trim()]),
  );
}

function resolveAll(tokens: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, value] of tokens) {
    let current = value;
    for (let depth = 0; depth < 4; depth++) {
      const reference = /^var\((--evo-color-[a-z0-9-]+)\)$/.exec(current);
      if (reference === null) break;
      current = tokens.get(reference[1] as string) as string;
    }
    out.set(name, current);
  }
  return out;
}

const LIGHT_RAW = block(":where(.evo-root)", null);
const LIGHT = resolveAll(LIGHT_RAW);
const DARK = resolveAll(new Map([...LIGHT_RAW, ...block(":where(.evo-root)", "@media (prefers-color-scheme: dark)")]));

function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = parseInt(hex.slice(1 + offset, 3 + offset), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

const contrast = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

/** The admin page's pairs: [foreground, background, minimum]. Text 4.5:1; a control's only edge and focus 3:1. */
const ADMIN_PAIRS: readonly (readonly [string, string, number])[] = [
  ["text", "bg", 4.5],
  ["text-muted", "bg-pressed", 4.5],
  ["text-subtle", "bg-subtle", 4.5],
  ["accent-text", "accent-subtle", 4.5],
  ["success", "success-subtle", 4.5],
  ["danger", "danger-subtle", 4.5],
  ["warning", "warning-subtle", 4.5],
  ["info", "info-subtle", 4.5],
  ["violet", "violet-subtle", 4.5],
  ["violet", "bg", 4.5],
  ["danger", "bg", 4.5],
  ["code-gutter", "code-bg", 4.5],
  ["toast-text", "toast-bg", 4.5],
  ["border", "bg", 3],
  ["accent", "bg", 3],
  ["focus", "bg", 3],
  ["danger-outline", "bg", 3],
  ["danger-outline", "danger-subtle", 3],
];

describe("contrast of the default tokens on the admin page", () => {
  for (const [theme, tokens] of [
    ["light", LIGHT],
    ["dark", DARK],
  ] as const) {
    it.each(ADMIN_PAIRS)(`${theme}: %s on %s at least %d:1`, (foreground, background, minimum) => {
      const a = tokens.get(`--evo-color-${foreground}`) as string;
      const b = tokens.get(`--evo-color-${background}`) as string;
      expect(contrast(a, b)).toBeGreaterThanOrEqual(minimum);
    });
  }

  it("the mockup's soft danger outline falls short of 3:1, so the button uses its own outline token", () => {
    expect(contrast(LIGHT.get("--evo-color-danger-border") as string, LIGHT.get("--evo-color-bg") as string)).toBeLessThan(3);
    expect(CSS).toMatch(/\.evo-admin-button\[data-evo-variant="danger-soft"\]\) \{\s*border: 1px solid var\(--evo-color-danger-outline\);/);
  });

  it("every colour token the admin rules use is declared", () => {
    const admin = CSS.slice(CSS.indexOf(":where(.evo-admin)"));
    const used = new Set([...admin.matchAll(/var\((--evo-color-[a-z0-9-]+)\)/g)].map((match) => match[1] as string));
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((name) => !LIGHT.has(name))).toEqual([]);
  });
});
