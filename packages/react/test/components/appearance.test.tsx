// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, the appearance option (REQ-0067, ARC-0019): a classNames entry adds its class beside the default for every
// part name in the map, in every state; with neither option the defaults render; variables are applied after mount
// through the CSSOM on each component's root, a name not starting --evo- is ignored, and with no variables no element has
// a style attribute.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { type AppearancePart, parts } from "../../src/appearance/index.js";
import { SignIn, UserButton, UserProfile } from "../../src/components/index.js";
import type { Appearance } from "../../src/provider/index.js";
import { ENGLISH_DATA, STATES, STATE_NAMES } from "./states.js";
import { installComponents, loadedProfile, makeContext, mountWith } from "./setup.js";

installComponents();

const PART_NAMES = Object.keys(parts) as AppearancePart[];
const APP_CLASSES = Object.fromEntries(PART_NAMES.map((part) => [part, `app-${part} app-shared`])) as Record<AppearancePart, string>;

/** The parts seen across the states, filled by the per-state cases below and read by the last one. */
const seen = new Set<AppearancePart>();

describe("the part map", () => {
  it("names each part once with a stable evo- class", () => {
    const classes = Object.values(parts);
    expect(new Set(classes).size).toBe(classes.length);
    for (const [part, className] of Object.entries(parts)) {
      expect(className).toMatch(/^evo-[a-z]+(-[a-z]+)*$/);
      expect(className).toBe(`evo-${part.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`);
    }
    expect(Object.isFrozen(parts)).toBe(true);
  });
});

describe("classNames", () => {
  it.each(STATE_NAMES)("%s: every part keeps its default class and gains the app's beside it", async (name) => {
    const tab = await (STATES[name] as (typeof STATES)[string])({ ...ENGLISH_DATA, appearance: { classNames: APP_CLASSES } });
    for (const part of PART_NAMES) {
      const own = parts[part];
      for (const element of tab.container.querySelectorAll(`.${own}`)) {
        seen.add(part);
        expect(element.classList.contains(own), part).toBe(true);
        expect(element.classList.contains(`app-${part}`), part).toBe(true);
        expect(element.classList.contains("app-shared"), part).toBe(true);
      }
      expect(tab.container.querySelectorAll(`.app-${part}`).length, part).toBe(tab.container.querySelectorAll(`.${own}`).length);
    }
    await tab.unmount();
  });

  it("the states above render every part in the map", () => {
    expect(PART_NAMES.filter((part) => !seen.has(part))).toEqual([]);
  });

  it.each(STATE_NAMES)("%s: with neither option, only default classes", async (name) => {
    const tab = await (STATES[name] as (typeof STATES)[string])(ENGLISH_DATA);
    const classes = new Set([...tab.container.querySelectorAll("[class]")].flatMap((element) => [...element.classList]));
    const known = new Set<string>([...Object.values(parts), "evo-root"]);
    expect([...classes].filter((className) => !known.has(className))).toEqual([]);
    expect(tab.container.querySelectorAll("[style]")).toHaveLength(0);
    await tab.unmount();
  });

  it("unknown part names, blank and non-string values are ignored", async () => {
    const appearance = { classNames: { card: "  ", header: 5, notAPart: "x", title: " app-title " } } as unknown as Appearance;
    const tab = await mountWith(makeContext({ isSignedIn: false, appearance }).value, () => createElement(SignIn));
    expect(tab.container.querySelector(".evo-card")?.className).toBe("evo-root evo-card");
    expect(tab.container.querySelector(".evo-header")?.className).toBe("evo-header");
    expect(tab.container.querySelector(".evo-title")?.className).toBe("evo-title app-title");
    expect(tab.container.querySelector(".x")).toBeNull();
  });
});

describe("variables", () => {
  const variables = { "--evo-color-accent": "#0b5cad", "--evo-radius-md": "2px", color: "red", "--other": "1px", "--evo-space-2": 7 } as unknown as Appearance["variables"];

  it.each([
    ["SignIn", SignIn, { isSignedIn: false }],
    ["UserButton", UserButton, {}],
    ["UserProfile", UserProfile, {}],
  ] as const)("%s: --evo- names are set on the root through the CSSOM; other names and non-strings are ignored", async (_name, component, over) => {
    if (component === UserProfile) loadedProfile();
    const tab = await mountWith(makeContext({ appearance: { variables }, ...over }).value, () => createElement(component as () => null));
    const root = tab.container.querySelector(".evo-root") as HTMLElement;
    expect(root.style.getPropertyValue("--evo-color-accent")).toBe("#0b5cad");
    expect(root.style.getPropertyValue("--evo-radius-md")).toBe("2px");
    expect(root.style.getPropertyValue("color")).toBe("");
    expect(root.style.getPropertyValue("--other")).toBe("");
    expect(root.style.getPropertyValue("--evo-space-2")).toBe("");
    expect(root.style.length).toBe(2);
    expect([...tab.container.querySelectorAll("[style]")]).toEqual([root]);
  });

  it("with no variables no element has a style attribute", async () => {
    loadedProfile();
    const tab = await mountWith(makeContext().value, () => createElement("div", null, createElement(UserButton), createElement(UserProfile)));
    expect(tab.container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("only ignored names set nothing, so no style attribute appears", async () => {
    const tab = await mountWith(makeContext({ isSignedIn: false, appearance: { variables: { color: "red" } as unknown as Appearance["variables"] } }).value, () => createElement(SignIn));
    expect(tab.container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("a changed override takes effect, and removing every variable removes the style attribute", async () => {
    const first = makeContext({ isSignedIn: false, appearance: { variables: { "--evo-color-accent": "#0b5cad" } } });
    const tab = await mountWith(first.value, () => createElement(SignIn));
    const root = tab.container.querySelector(".evo-root") as HTMLElement;
    await tab.setContext({ ...first.value, appearance: { variables: { "--evo-color-bg": "#fafafa" } } });
    expect(root.style.getPropertyValue("--evo-color-accent")).toBe("");
    expect(root.style.getPropertyValue("--evo-color-bg")).toBe("#fafafa");
    await tab.setContext({ ...first.value, appearance: {} });
    expect(root.hasAttribute("style")).toBe(false);
  });
});
