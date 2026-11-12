// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// TST-0091, AdminPanel rendered on the server, where there is no window: a signed-in admin's page renders its root
// without reading the address bar, a signed-out visitor gets the not-available state, and neither markup has a style
// attribute, script or inline handler.
// @vitest-environment node

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AdminPanel } from "../../src/admin/index.js";
import { AuthContext } from "../../src/provider/index.js";
import { inlineCodeInHtml } from "../components/setup.js";
import { adminContext } from "./fixtures.js";

const render = (value: ReturnType<typeof adminContext>["value"]): string => renderToString(createElement(AuthContext.Provider, { value }, createElement(AdminPanel)));

describe("AdminPanel on the server", () => {
  it("renders a signed-in admin's root without touching window, and leaves the body to the browser", () => {
    expect(typeof globalThis.window).toBe("undefined");
    const html = render(adminContext().value);
    expect(html).toContain("evo-admin");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Not available");
    expect(inlineCodeInHtml(html)).toEqual([]);
  });

  it("renders the not-available state for a signed-out visitor", () => {
    const html = render(adminContext({ isSignedIn: false, userId: null, sessionId: null, user: null }).value);
    expect(html).toContain("Not available");
    expect(inlineCodeInHtml(html)).toEqual([]);
  });
});
