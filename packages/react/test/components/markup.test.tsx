// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, CSP (REQ-0029, REQ-0077, ARC-0019): the rendered markup of every state has no style attribute, no script
// element and no inline event-handler attribute, and the server-rendered markup has none either. The source scans are
// in source.test.ts.

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SignIn, UserButton, UserProfile } from "../../src/components/index.js";
import { AuthContext } from "../../src/provider/index.js";
import { ENGLISH_DATA, STATES, STATE_NAMES } from "./states.js";
import { inlineCode, inlineCodeInHtml, installComponents, makeContext } from "./setup.js";

installComponents();

describe("rendered markup", () => {
  it.each(STATE_NAMES)("%s: no style attribute, script or inline handler", async (name) => {
    const tab = await (STATES[name] as (typeof STATES)[string])(ENGLISH_DATA);
    expect(tab.container.innerHTML).not.toBe("");
    expect(inlineCode(tab.container)).toEqual([]);
    await tab.unmount();
  });

  it.each(STATE_NAMES)("%s, with appearance.variables: only the component roots carry a style attribute", async (name) => {
    const tab = await (STATES[name] as (typeof STATES)[string])({ ...ENGLISH_DATA, appearance: { variables: { "--evo-color-accent": "#0b5cad" } } });
    const styled = [...tab.container.querySelectorAll("[style]")];
    expect(styled.length).toBeGreaterThan(0);
    expect(styled.every((element) => element.classList.contains("evo-root"))).toBe(true);
    expect(inlineCode(tab.container).filter((entry) => !entry.endsWith("[style]"))).toEqual([]);
    await tab.unmount();
  });

  it("the server markup has no style attribute, script or handler in any state, even with variables", () => {
    const appearance = { variables: { "--evo-color-accent": "#0b5cad" } } as const;
    const user = { id: "user_a", name: "Ada Lovelace", picture: "https://avatars.example.com/u/1" };
    const contexts = [
      makeContext({ isSignedIn: false, userId: null, sessionId: null, user: null, appearance }).value,
      makeContext({ appearance, user }).value,
      makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null, appearance }).value,
    ];
    let rendered = 0;
    for (const value of contexts) {
      for (const component of [SignIn, UserButton, UserProfile]) {
        const html = renderToString(createElement(AuthContext.Provider, { value }, createElement(component as () => null)));
        rendered += html === "" ? 0 : 1;
        expect(inlineCodeInHtml(html), `${component.name}`).toEqual([]);
      }
    }
    expect(rendered).toBe(3);
  });
});
