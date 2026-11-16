// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018 over the files themselves, extended by TST-0096 for the approved look. styles.css: every --evo-* token on the
// root class, light and dark values, the page's data-evo-theme blocks equal to them, the WCAG contrast of REQ-0029 from
// the token values in the file, a role token naming a step of the neutral scale resolved to it (text at least 4.5:1 on
// its background; control borders and the focus indicator at least 3:1 against their surroundings), every colour token
// in a tested pair or named as decorative with its reason, no colour literal outside a token's declaration, and every
// rule at zero specificity with no !important. The source: no dangerouslySetInnerHTML, no style prop, no run-time style
// injection.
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
    // A @keyframes block holds keyframes, not rules: it has no selector to scope and no colour.
    if (prelude.startsWith("@keyframes")) continue;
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

/** A theme's colour tokens with each var(--evo-color-…) reference replaced by the value it names. */
function resolved(tokens: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, value] of colours(tokens)) {
    let current = value;
    for (let depth = 0; depth < 4; depth++) {
      const reference = /^var\((--evo-color-[a-z0-9-]+)\)$/.exec(current);
      if (reference === null) break;
      const target = tokens.get(reference[1] as string);
      expect(target, `${name} names ${reference[1]}`).toBeDefined();
      current = target as string;
    }
    out.set(name, current);
  }
  return out;
}

// The dark theme redefines some tokens; the others, such as the roles that name a step of the neutral scale, follow.
const LIGHT_COLOURS = resolved(LIGHT);
const DARK_COLOURS = resolved(new Map([...LIGHT, ...DARK]));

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

/** Each pair the stylesheet uses: [foreground, background, minimum, where]. Text 4.5:1; outlines and focus 3:1. */
const PAIRS: readonly (readonly [string, string, number, string])[] = [
  ["text", "bg", 4.5, "body text on cards, menus and dialogs"],
  ["text", "bg-subtle", 4.5, "text on a subtle surface"],
  ["text", "bg-hover", 4.5, "a provider button or secondary button when hovered"],
  ["text", "bg-pressed", 4.5, "a menu item when hovered or focused"],
  ["text", "canvas", 4.5, "a page drawn on the canvas colour"],
  ["text", "accent-subtle", 4.5, "text on an accent banner"],
  ["text", "danger-subtle", 4.5, "the delete heading in the danger zone"],
  ["text", "code-bg", 4.5, "code text"],
  ["text-muted", "bg", 4.5, "section titles, notices and the close control"],
  ["text-muted", "bg-subtle", 4.5, "the device tile's icon"],
  ["text-muted", "bg-hover", 4.5, "a quiet control's text on a hovered row"],
  ["text-muted", "bg-pressed", 4.5, "the menu item icon on a hovered item"],
  ["text-muted", "canvas", 4.5, "secondary text on the canvas"],
  ["text-muted", "danger-subtle", 4.5, "the danger zone's description"],
  ["text-subtle", "bg", 4.5, "logins, dates and the provider button's chevron"],
  ["text-subtle", "bg-subtle", 4.5, "dates on a subtle surface"],
  ["text-subtle", "bg-hover", 4.5, "dates on a hovered row"],
  ["text-subtle", "bg-pressed", 4.5, "counts on a pressed control"],
  ["text-subtle", "canvas", 4.5, "labels on the canvas"],
  ["accent-text", "bg", 4.5, "the text-link controls: retry and continue"],
  ["accent-text", "accent-subtle", 4.5, "the this-device badge"],
  ["accent-hover", "bg", 4.5, "a text-link control when hovered"],
  ["on-accent", "accent", 4.5, "the label of a primary button"],
  ["on-accent", "accent-hover", 4.5, "a primary button when hovered"],
  ["accent", "bg", 3, "the fill of a primary button and the selected-tab mark"],
  ["danger", "bg", 4.5, "error lines"],
  ["danger", "bg-subtle", 4.5, "an error line on a subtle surface"],
  ["danger", "danger-subtle", 4.5, "the confirmation dialog's icon and a danger badge"],
  ["on-danger", "danger-solid", 4.5, "the labels of Delete account and the confirm button"],
  ["on-danger", "danger-hover", 4.5, "those buttons when hovered"],
  ["danger-solid", "bg", 3, "the fill of a danger button against its surface"],
  ["danger-outline", "bg", 3, "the outline of the admin page's soft danger button, its only edge"],
  ["danger-outline", "danger-subtle", 3, "that outline when the button is hovered"],
  ["success", "bg", 4.5, "success text"],
  ["success", "success-subtle", 4.5, "a success badge"],
  ["warning", "bg", 4.5, "warning text"],
  ["warning", "warning-subtle", 4.5, "a warning badge"],
  ["info", "bg", 4.5, "information text"],
  ["info", "info-subtle", 4.5, "an information badge"],
  ["violet", "bg", 4.5, "the admin tag"],
  ["violet", "violet-subtle", 4.5, "an admin badge"],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((hue) => [`avatar-${hue}-fg`, `avatar-${hue}-bg`, 4.5, "an avatar's initials"] as const),
  ["on-tile", "tile-ink", 4.5, "a provider tile's letter"],
  ["on-tile", "tile-amber", 4.5, "a provider tile's letter"],
  ["on-tile", "tile-teal", 4.5, "a provider tile's letter"],
  ["code-key", "code-bg", 4.5, "a JSON key"],
  ["code-string", "code-bg", 4.5, "a JSON string"],
  ["code-number", "code-bg", 4.5, "a JSON number"],
  ["code-literal", "code-bg", 4.5, "a JSON literal"],
  ["code-punct", "code-bg", 4.5, "JSON punctuation"],
  ["code-gutter", "code-bg", 4.5, "line numbers beside code"],
  ["toast-text", "toast-bg", 4.5, "a toast"],
  ["border", "bg", 3, "control outlines: provider buttons, Sign out everywhere, Cancel, inputs"],
  ["border", "bg-subtle", 3, "a control outline on a subtle surface"],
  ["border", "bg-hover", 3, "a control outline on a hovered row"],
  ["border-strong", "bg", 3, "a control outline when hovered"],
  ["border-strong", "bg-hover", 3, "a hovered control's outline on its hover background"],
  ["focus", "bg", 3, "the focus ring drawn inside a menu item, and the forced-colours outline"],
  ["focus", "bg-pressed", 3, "the focus ring inside a focused menu item"],
  ["focus-ring", "bg", 3, "the focus ring around a control"],
  ["focus-ring", "bg-subtle", 3, "the focus ring on a subtle surface"],
  ["focus-ring", "bg-hover", 3, "the focus ring on a hovered row"],
];

/**
 * Colour tokens no contrast rule applies to, each with the reason. Everything else is in a pair above. Outlines named
 * here belong to surfaces, badges and banners whose text names them, never to a control whose edge only they draw.
 */
const DECORATIVE: Readonly<Record<string, string>> = {
  "border-subtle": "dividers and the outlines of cards, menus, lists and dialogs",
  "accent-border": "the outline of an accent badge or banner, and the open account button's ring beside the open menu",
  "danger-border": "the outline of the danger zone, a danger badge and the confirmation icon",
  "success-border": "the outline of a success badge",
  "warning-border": "the outline of a warning badge",
  "info-border": "the outline of an information badge",
  "violet-border": "the outline of an admin badge",
  "code-border": "the rule beside the line numbers",
  scrim: "the backdrop behind a modal dialog",
  skeleton: "a loading placeholder, which has no text",
  "skeleton-shine": "a loading placeholder's moving highlight",
  "qr-plate": "the white behind a QR code, which is an image with no text",
};

/** The neutral scale the role tokens draw from: checked through the roles that name its steps. */
const isScaleStep = (name: string): boolean => /^--evo-color-neutral-\d+$/.test(name);

describe("styles.css tokens", () => {
  it("declares every token on the root class: colour, radius, spacing, shadow, font, focus ring and motion", () => {
    for (const prefix of ["--evo-color-", "--evo-radius-", "--evo-space-", "--evo-shadow-", "--evo-font-"]) {
      expect([...LIGHT.keys()].some((name) => name.startsWith(prefix)), prefix).toBe(true);
    }
    expect([...LIGHT.keys()].filter((name) => !/^--evo-((color|radius|space|shadow|font)-[a-z0-9-]+|focus-ring|duration|ease)$/.test(name))).toEqual([]);
  });

  it("keeps every token name the stylesheet had before the approved look", () => {
    const kept = ["bg", "bg-subtle", "text", "text-muted", "border", "accent", "danger", "on-danger", "focus"].map((name) => `--evo-color-${name}`);
    kept.push("--evo-radius-sm", "--evo-radius-md", "--evo-radius-full", "--evo-space-1", "--evo-space-2", "--evo-space-3", "--evo-space-4", "--evo-space-5");
    kept.push("--evo-font-family", "--evo-font-size-sm", "--evo-font-size-md", "--evo-font-size-lg", "--evo-font-size-xl", "--evo-font-weight-normal", "--evo-font-weight-medium", "--evo-font-weight-bold", "--evo-font-line-height");
    expect(kept.filter((name) => !LIGHT.has(name))).toEqual([]);
  });

  it("each colour token is #rrggbb, a reference to another colour token, or the backdrop's translucent colour", () => {
    for (const [name, value] of [...colours(LIGHT), ...colours(DARK)]) {
      if (name === "--evo-color-scrim") expect(value, name).toMatch(/^rgba\(\d+, \d+, \d+, 0?\.\d+\)$/);
      else expect(value, name).toMatch(/^(#[0-9a-f]{6}|var\(--evo-color-[a-z0-9-]+\))$/i);
    }
    for (const [name, value] of [...LIGHT_COLOURS, ...DARK_COLOURS]) if (name !== "--evo-color-scrim") expect(value, name).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("the dark block redefines colour and shadow tokens only, each declared in light, and every shadow", () => {
    expect([...DARK.keys()].filter((name) => !LIGHT.has(name) || !/^--evo-(color|shadow)-/.test(name))).toEqual([]);
    const shadows = [...LIGHT.keys()].filter((name) => name.startsWith("--evo-shadow-"));
    expect(shadows.filter((name) => !DARK.has(name))).toEqual([]);
  });

  it("data-evo-theme on the page wins over the media query and repeats the light and dark values exactly", () => {
    const forcedLight = tokensOf(':where([data-evo-theme="light"] .evo-root)', null);
    const forcedDark = tokensOf(':where([data-evo-theme="dark"] .evo-root)', null);
    expect(forcedLight).toEqual(new Map([...DARK.keys()].map((name) => [name, LIGHT.get(name)])));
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
    ["light", LIGHT_COLOURS],
    ["dark", DARK_COLOURS],
  ] as const) {
    it.each(PAIRS)(`${theme}: %s on %s at least %d:1 (%s)`, (foreground, background, minimum) => {
      const a = tokens.get(`--evo-color-${foreground}`);
      const b = tokens.get(`--evo-color-${background}`);
      expect(a, foreground).toBeDefined();
      expect(b, background).toBeDefined();
      expect(contrast(a as string, b as string)).toBeGreaterThanOrEqual(minimum);
    });
  }

  it("the input and secondary-button outline is moved from the mockup's value to meet 3:1, darker in light and lighter in dark", () => {
    expect(contrast("#cbc9c2", "#ffffff")).toBeLessThan(3);
    expect(contrast("#45433f", "#1a1917")).toBeLessThan(3);
    expect(luminance(LIGHT_COLOURS.get("--evo-color-border") as string)).toBeLessThan(luminance("#cbc9c2"));
    expect(luminance(DARK_COLOURS.get("--evo-color-border") as string)).toBeGreaterThan(luminance("#45433f"));
  });

  it("the hover outline is stronger than the outline at rest in both themes", () => {
    for (const [tokens, background] of [
      [LIGHT_COLOURS, "--evo-color-bg"],
      [DARK_COLOURS, "--evo-color-bg"],
    ] as const) {
      const bg = tokens.get(background) as string;
      expect(contrast(tokens.get("--evo-color-border-strong") as string, bg)).toBeGreaterThan(contrast(tokens.get("--evo-color-border") as string, bg));
    }
  });

  it("every --evo-color-* token is part of at least one tested pair, a step of the neutral scale, or named as decorative", () => {
    const tested = new Set(PAIRS.flatMap(([foreground, background]) => [`--evo-color-${foreground}`, `--evo-color-${background}`]));
    const untested = [...colours(LIGHT).keys()].filter((name) => !tested.has(name) && !isScaleStep(name) && !Object.hasOwn(DECORATIVE, name.slice("--evo-color-".length)));
    expect(untested).toEqual([]);
    expect(Object.keys(DECORATIVE).filter((name) => !LIGHT.has(`--evo-color-${name}`) || tested.has(`--evo-color-${name}`))).toEqual([]);
  });

  it("every colour token the rules use is declared", () => {
    const used = new Set([...CSS.matchAll(/var\((--evo-color-[a-z0-9-]+)\)/g)].map((match) => match[1] as string));
    expect(used.has("--evo-color-avatar-1-bg")).toBe(true);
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
  it("none outside the declaration of a colour or shadow token", () => {
    const offenders: string[] = [];
    for (const rule of RULES) {
      for (const [name, value] of rule.declarations) {
        if (name.startsWith("--evo-color-") || name.startsWith("--evo-shadow-")) continue;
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
    // A pseudo-element cannot sit inside :where(), so the provider tile's letter, the dialog's backdrop and the admin
    // search's placeholder follow it; a single class of the app's with the same pseudo-element still wins.
    const loose = RULES.filter((rule) => {
      const selector = rule.selector.replace(/::(before|backdrop|placeholder)$/, "");
      if (!selector.startsWith(":where(") || !selector.endsWith(")")) return true;
      let depth = 0;
      for (let i = ":where".length; i < selector.length; i++) {
        if (selector[i] === "(") depth++;
        if (selector[i] === ")") depth--;
        if (depth === 0 && i < selector.length - 1) return true;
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
