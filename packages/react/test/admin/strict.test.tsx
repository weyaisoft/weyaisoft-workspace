// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// TST-0091, AdminPanel under React's StrictMode, as a development build renders it: every effect runs, is cleaned up
// and runs again on mount, and the answers to a revoke and to a ban still reach the page; a return from reverification
// with the stored pending action still opens its confirmation, though the first render runs twice.

import { StrictMode, createElement } from "react";
import { describe, expect, it } from "vitest";

import { AdminPanel } from "../../src/admin/index.js";
import { PENDING_KEY } from "../../src/admin/user.js";
import { click, locate, mountWith } from "../components/setup.js";
import { $, $$, ADA, type Reply, ADA_ENTRY, ME, DONE, KJ_ENTRY, ME_ENTRY, SID_1, SID_2, TURING_ENTRY, adaDetail, adminContext, button, installAdmin, meReply, routes, sessions, usersPage } from "./fixtures.js";

installAdmin();

const text = (root: HTMLElement): string => root.textContent ?? "";

/** Queues a read's reply twice: StrictMode runs the effect that sends it twice. */
const twice = (path: string, reply: Reply): void => routes.current.on("GET", path, reply, reply);

async function openAdaStrict(): Promise<HTMLElement> {
  twice("/me", meReply());
  twice("/admin/users", usersPage([ADA_ENTRY, TURING_ENTRY, KJ_ENTRY, ME_ENTRY]));
  const tab = await mountWith(adminContext().value, () => createElement(StrictMode, null, createElement(AdminPanel)));
  twice("/admin/user", adaDetail());
  twice("/admin/user/sessions", sessions([SID_1, SID_2]));
  await click($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
  return tab.container;
}

describe("AdminPanel under StrictMode", () => {
  it("a revoked session's answer reaches the page", async () => {
    const root = await openAdaStrict();
    await click(button(root, "Sessions2"));
    routes.current.on("POST", "/admin/sessions/revoke", DONE);
    twice("/admin/user", adaDetail());
    twice("/admin/user/sessions", sessions([SID_2]));
    await click($$(root, "button.evo-admin-revoke-button")[0] as HTMLElement);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Session revoked");
  });

  it("a ban's answer reaches the page", async () => {
    const root = await openAdaStrict();
    await click(button(root, "Ban"));
    routes.current.on("POST", "/admin/user/ban", DONE);
    twice("/admin/user", adaDetail({ bannedAt: Date.now() }));
    twice("/admin/user/sessions", sessions([]));
    await click(button(document.body, "Ban user"));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([["/admin/user/ban", { userId: ADA }]]);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Ada Lovelace is banned");
  });

  it("a return with the stored pending action opens its confirmation, and the entry is gone", async () => {
    const nonce = "Zq3xN0_aYb-7c8D9e1F2gH";
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ me: ME, action: "ban", userId: ADA, nonce, expiresAt: Date.now() + 600_000 }));
    locate(`/admin?evo_reverified=admin-${nonce}`);
    twice("/me", meReply());
    twice("/admin/user", adaDetail());
    twice("/admin/user/sessions", sessions([SID_1]));
    await mountWith(adminContext().value, () => createElement(StrictMode, null, createElement(AdminPanel)));
    const open = document.querySelector<HTMLElement>("dialog[open]");
    expect(text(open?.querySelector("h2") as HTMLElement)).toBe("Ban Ada Lovelace?");
    expect(text(open as HTMLElement)).toContain("You confirmed with GitHub");
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(window.location.search).toBe("");
  });
});
