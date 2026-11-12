// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018 over the files themselves. styles.css: every --evo-* token on the root class, light and dark values, the
// page's data-evo-theme blocks equal to them, the WCAG contrast of REQ-0029 from the token values in the file (text at
// least 4.5:1 on its background; control borders and the focus indicator at least 3:1 against their surroundings), every
// colour token in a tested pair, no colour literal outside a colour token's declaration, and every rule at zero
// specificity with no !important. The source: no dangerouslySetInnerHTML, no style prop, no run-time style injection.
// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const CSS = readFileSync(join(SRC, "styles.css"), "utf8");

// ---- a small CSS reader: top-level rules and the rules inside @media blocks ----------------------------------------

interface Rule {
  readonly media: string | null;
  readonly selector: string;
  readonly declarations: readonly (readonly [string, string])[];
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}

function blocks(text: string): { prelude: string; body: string }[] {
  const found: { prelude: string; body: string }[] = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      if (depth === 0) open = i;
      depth++;
    } else if (text[i] === "}") {
      depth--;
      if (depth === 0) {
        found.push({ prelude: text.slice(start, open).trim(), body: text.slice(open + 1, i) });
        start = i + 1;
      }
    }
  }
  expect(depth, "balanced braces in styles.css").toBe(0);
  return found;
}

function declarations(body: string): [string, string][] {
  return body
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const colon = part.indexOf(":");
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    });
}

function rules(text: string): Rule[] {
  const out: Rule[] = [];
  for (const { prelude, body } of blocks(stripComments(text))) {
    if (prelude.startsWith("@media")) {
      for (const inner of blocks(body)) out.push({ media: prelude, selector: inner.prelude, declarations: declarations(inner.body) });
    } else {
      out.push({ media: null, selector: prelude, declarations: declarations(body) });
    }
  }
  return out;
}

const RULES = rules(CSS);

function tokensOf(selector: string, media: string | null): Map<string, string> {
  const rule = RULES.find((entry) => entry.selector === selector && entry.media === media && entry.declarations.some(([name]) => name.startsWith("--evo-color-")));
  expect(rule, `${media ?? ""} ${selector}`).toBeDefined();
  return new Map((rule as Rule).declarations.filter(([name]) => name.startsWith("--evo-")));
}

const LIGHT = tokensOf(":where(.evo-root)", null);
const DARK = tokensOf(":where(.evo-root)", "@media (prefers-color-scheme: dark)");
const colours = (tokens: Map<string, string>): Map<string, string> => new Map([...tokens].filter(([name]) => name.startsWith("--evo-color-")));

// ---- WCAG 2.2 relative luminance and contrast ratio ----------------------------------------------------------------

function luminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (match === null) throw new Error(`a colour token is not #rrggbb: ${hex}`);
  const channel = (offset: number): number => {
    const value = parseInt((match[1] as string).slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Each pair the stylesheet uses: [foreground, background, minimum, where]. */
const PAIRS: readonly (readonly [string, string, number, string])[] = [
  ["text", "bg", 4.5, "body text on cards, menus and dialogs"],
  ["text", "bg-subtle", 4.5, "text on a hovered control, the avatar initials and the this-device badge"],
  ["text-muted", "bg", 4.5, "logins, dates and notices"],
  ["text-muted", "bg-subtle", 4.5, "the close control when hovered"],
  ["accent", "bg", 4.5, "the text-link controls: revoke, retry, continue"],
  ["accent", "bg-subtle", 4.5, "a text-link control when hovered"],
  ["danger", "bg", 4.5, "error lines and the Delete account label"],
  ["danger", "bg-subtle", 4.5, "Delete account when hovered"],
  ["on-danger", "danger", 4.5, "the label of the confirm button"],
  ["border", "bg", 3, "control borders: provider buttons, menu, dialog, compact buttons, badge"],
  ["border", "bg-subtle", 3, "a control border on a hovered background"],
  ["danger", "bg", 3, "the Delete account border"],
  ["focus", "bg", 3, "the focus indicator around a control"],
  ["focus", "bg-subtle", 3, "the focus indicator on a hovered menu item"],
];

describe("styles.css tokens", () => {
  it("declares every token on the root class: colour, radius, spacing and font", () => {
    for (const prefix of ["--evo-color-", "--evo-radius-", "--evo-space-", "--evo-font-"]) {
      expect([...LIGHT.keys()].some((name) => name.startsWith(prefix)), prefix).toBe(true);
    }
    expect([...LIGHT.keys()].every((name) => /^--evo-(color|radius|space|font)-[a-z0-9-]+$/.test(name))).toBe(true);
  });

  it("the dark block sets exactly the colour tokens, each a #rrggbb value", () => {
    expect([...DARK.keys()].sort()).toEqual([...colours(LIGHT).keys()].sort());
    for (const value of [...colours(LIGHT).values(), ...DARK.values()]) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("data-evo-theme on the page wins over the media query and repeats the light and dark values exactly", () => {
    const forcedLight = tokensOf(':where([data-evo-theme="light"] .evo-root)', null);
    const forcedDark = tokensOf(':where([data-evo-theme="dark"] .evo-root)', null);
    expect(forcedLight).toEqual(colours(LIGHT));
    expect(forcedDark).toEqual(DARK);
    const order = (selector: string, media: string | null): number => RULES.findIndex((rule) => rule.selector === selector && rule.media === media);
    const media = order(":where(.evo-root)", "@media (prefers-color-scheme: dark)");
    expect(order(':where([data-evo-theme="light"] .evo-root)', null)).toBeGreaterThan(media);
    expect(order(':where([data-evo-theme="dark"] .evo-root)', null)).toBeGreaterThan(media);
  });

  it("no token is declared anywhere but the root-class blocks", () => {
    const tokenRules = RULES.filter((rule) => rule.declarations.some(([name]) => name.startsWith("--")));
    expect(tokenRules.map((rule) => rule.selector).sort()).toEqual(
      [":where(.evo-root)", ":where(.evo-root)", ':where([data-evo-theme="dark"] .evo-root)', ':where([data-evo-theme="light"] .evo-root)'].sort(),
    );
  });
});

describe("contrast of the default tokens (REQ-0029)", () => {
  for (const [theme, tokens] of [
    ["light", colours(LIGHT)],
    ["dark", DARK],
  ] as const) {
    it.each(PAIRS)(`${theme}: %s on %s at least %d:1 (%s)`, (foreground, background, minimum) => {
      const a = tokens.get(`--evo-color-${foreground}`);
      const b = tokens.get(`--evo-color-${background}`);
      expect(a, foreground).toBeDefined();
      expect(b, background).toBeDefined();
      expect(contrast(a as string, b as string)).toBeGreaterThanOrEqual(minimum);
    });
  }

  it("every --evo-color-* token is part of at least one tested pair", () => {
    const tested = new Set(PAIRS.flatMap(([foreground, background]) => [`--evo-color-${foreground}`, `--evo-color-${background}`]));
    expect([...colours(LIGHT).keys()].filter((name) => !tested.has(name))).toEqual([]);
  });

  it("every colour token the rules use is declared", () => {
    const used = new Set([...CSS.matchAll(/var\((--evo-color-[a-z-]+)\)/g)].map((match) => match[1] as string));
    expect([...used].filter((name) => !LIGHT.has(name))).toEqual([]);
  });

  it("the calculation matches the WCAG reference values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrast("#ffffff", "#ffffff")).toBe(1);
  });
});

// ---- colour literals ------------------------------------------------------------------------------------------------

const NAMED_COLOURS =
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field fieldtext highlight highlighttext selecteditem selecteditemtext mark marktext graytext accentcolor accentcolortext".split(
    " ",
  );

/** The colour literals in a declaration value: hex, colour functions and named colours. */
export function colourLiterals(value: string): string[] {
  const found: string[] = [];
  for (const match of value.matchAll(/#[0-9a-f]{3,8}\b/gi)) found.push(match[0]);
  for (const match of value.matchAll(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|device-cmyk)\(/gi)) found.push(match[0]);
  const words = value.replace(/"[^"]*"|'[^']*'/g, " ").match(/-?[a-z][a-z0-9-]*/gi) ?? [];
  for (const word of words) if (NAMED_COLOURS.includes(word.toLowerCase())) found.push(word);
  return found;
}

describe("colour literals", () => {
  it("none outside a colour token's declaration", () => {
    const offenders: string[] = [];
    for (const rule of RULES) {
      for (const [name, value] of rule.declarations) {
        if (name.startsWith("--evo-color-")) continue;
        for (const literal of colourLiterals(value)) offenders.push(`${rule.selector} { ${name}: ${value} } has ${literal}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the scan finds each kind of literal", () => {
    expect(colourLiterals("1px solid #fff")).toEqual(["#fff"]);
    expect(colourLiterals("rgb(0 0 0 / 50%)")).toEqual(["rgb("]);
    expect(colourLiterals("0 0 0 2px oklch(60% 0.1 200)")).toEqual(["oklch("]);
    expect(colourLiterals("1px solid Red")).toEqual(["Red"]);
    expect(colourLiterals("transparent")).toEqual(["transparent"]);
    expect(colourLiterals("color-mix(in srgb, var(--evo-color-border) 45%, var(--evo-color-bg))")).toEqual([]);
    expect(colourLiterals('system-ui, "Segoe UI", sans-serif')).toEqual([]);
  });
});

describe("specificity", () => {
  it("every rule is one :where() so a single class of the app's wins, and nothing is !important", () => {
    const loose = RULES.filter((rule) => {
      if (!rule.selector.startsWith(":where(") || !rule.selector.endsWith(")")) return true;
      let depth = 0;
      for (let i = ":where".length; i < rule.selector.length; i++) {
        if (rule.selector[i] === "(") depth++;
        if (rule.selector[i] === ")") depth--;
        if (depth === 0 && i < rule.selector.length - 1) return true;
      }
      return false;
    });
    expect(loose.map((rule) => rule.selector)).toEqual([]);
    expect(stripComments(CSS)).not.toMatch(/!important/);
  });

  it("respects prefers-reduced-motion", () => {
    const reduced = RULES.filter((rule) => rule.media === "@media (prefers-reduced-motion: reduce)");
    expect(reduced.flatMap((rule) => rule.declarations)).toContainEqual(["transition", "none"]);
  });
});

// ---- the source ------------------------------------------------------------------------------------------------------

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("source", () => {
  const files = sourceFiles(SRC);
  const name = (file: string): string => relative(SRC, file).replaceAll("\\", "/");

  it("has no dangerouslySetInnerHTML anywhere in the package", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((file) => readFileSync(file, "utf8").includes("dangerouslySetInnerHTML")).map(name)).toEqual([]);
  });

  it("passes no style prop and injects no stylesheet at run time", () => {
    const pattern = /\bstyle=\{|\binsertRule\b|adoptedStyleSheets|createElement\(\s*["']style["']|<style\b|new CSSStyleSheet|\.cssText\b|setAttribute\(\s*["']style["']/;
    expect(files.filter((file) => pattern.test(readFileSync(file, "utf8"))).map(name)).toEqual([]);
  });

  it("writes to the CSSOM only in the appearance module", () => {
    expect(files.filter((file) => /\.style\.setProperty\(/.test(readFileSync(file, "utf8"))).map(name)).toEqual(["appearance/index.ts"]);
  });

  it("imports nothing from @evo-auth/core in the components, appearance or entry point", () => {
    const own = files.filter((file) => /^(components|appearance)\//.test(name(file)) || name(file) === "index.ts");
    expect(own.length).toBeGreaterThan(8);
    expect(own.filter((file) => /@evo-auth\/core/.test(readFileSync(file, "utf8"))).map(name)).toEqual([]);
  });
});
