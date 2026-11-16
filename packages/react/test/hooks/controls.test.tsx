// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// TST-0050, control components: SignedIn, SignedOut and AuthLoading in each state, RedirectToSignIn's exact URL and what
// it keeps, SignInButton's navigation and SignOutButton's in-flight and failure behaviour.

import { StrictMode, act, createElement } from "react";
import { renderToString } from "react-dom/server";
import { type MockInstance, describe, expect, it, vi } from "vitest";

import { AuthLoading, RedirectToSignIn, SignInButton, SignOutButton, SignedIn, SignedOut } from "../../src/controls/index.js";
import { navigation } from "../../src/controls/navigate.js";
import { useAuth } from "../../src/hooks/index.js";
import { AuthContext, type AuthContextValue } from "../../src/provider/index.js";
import { inAct, makeToken, signedIn } from "../provider/fakes.js";
import { CONFIG, installEnvironment, makeContext, mountProvided, mountWith, ok, server, settle, signedOutContext, styled } from "./harness.js";

installEnvironment();

const FIRST = CONFIG.providers[0] as { id: string; label: string };
const TWO_PROVIDERS = { ...CONFIG, providers: [...CONFIG.providers, { id: "gitlab", label: "GitLab" }] };

function spyNavigation(): MockInstance<typeof navigation.assign> {
  return vi.spyOn(navigation, "assign").mockImplementation(() => undefined);
}

function locate(path: string): void {
  history.replaceState(null, "", `${window.location.origin}${path}`);
}

const STATES: readonly [string, () => AuthContextValue, { in: boolean; out: boolean; loading: boolean }][] = [
  ["loading", () => makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value, { in: false, out: false, loading: true }],
  ["not loaded even with a signed-in flag", () => makeContext({ isLoaded: false }).value, { in: false, out: false, loading: true }],
  ["signed in", () => makeContext().value, { in: true, out: false, loading: false }],
  ["signed out", () => signedOutContext().value, { in: false, out: true, loading: false }],
  ["signed out after an identity change", () => signedOutContext({ identityChanged: true }).value, { in: false, out: true, loading: false }],
];

describe("SignedIn, SignedOut and AuthLoading", () => {
  describe.each(STATES)("%s", (_name, context, shown) => {
    it("SignedIn", async () => {
      const tab = await mountWith(context(), () => createElement(SignedIn, null, createElement("p", null, "content")));
      expect(tab.container.textContent).toBe(shown.in ? "content" : "");
    });

    it("SignedOut", async () => {
      const tab = await mountWith(context(), () => createElement(SignedOut, null, createElement("p", null, "content")));
      expect(tab.container.textContent).toBe(shown.out ? "content" : "");
    });

    it("AuthLoading", async () => {
      const tab = await mountWith(context(), () => createElement(AuthLoading, null, createElement("p", null, "content")));
      expect(tab.container.textContent).toBe(shown.loading ? "content" : "");
    });
  });

  it("add no element of their own around the children", async () => {
    const tab = await mountWith(makeContext().value, () => createElement(SignedIn, null, createElement("p", null, "content")));
    expect(tab.container.innerHTML).toBe("<p>content</p>");
  });

  it("follow the context when it changes", async () => {
    const tab = await mountWith(makeContext().value, () =>
      createElement("div", null, createElement(SignedIn, null, "in"), createElement(SignedOut, null, "out"), createElement(AuthLoading, null, "loading")),
    );
    expect(tab.container.textContent).toBe("in");
    await tab.setContext(signedOutContext().value);
    expect(tab.container.textContent).toBe("out");
    await tab.setContext(makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value);
    expect(tab.container.textContent).toBe("loading");
  });

  it("render the same markup on a server as in the browser", async () => {
    const ui = (): ReturnType<typeof createElement> => createElement("div", null, createElement(SignedIn, null, "in"), createElement(SignedOut, null, "out"));
    const context = makeContext().value;
    const html = renderToString(createElement(AuthContext.Provider, { value: context }, ui()));
    const tab = await mountWith(context, ui);
    expect(html).toBe("<div>in</div>");
    expect(tab.container.innerHTML).toBe(html);
  });
});

describe("RedirectToSignIn", () => {
  it("renders nothing and navigates once to signInUrl with the current path and query, and no fragment", async () => {
    const assign = spyNavigation();
    locate("/app/page?x=1&y=a%20b#section");
    const tab = await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(tab.container.innerHTML).toBe("");
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/sign-in?redirect=%2Fapp%2Fpage%3Fx%3D1%26y%3Da%2520b");
  });

  it("keeps nothing in sessionStorage or localStorage", async () => {
    spyNavigation();
    locate("/app?x=1");
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("adds redirect to a signInUrl that already has a query, keeping that query", async () => {
    const assign = spyNavigation();
    locate("/app?x=1");
    const context = signedOutContext({ publicConfig: { ...CONFIG, signInUrl: "/sign-in?theme=dark&lang=en" } }).value;
    await mountWith(context, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledWith("/sign-in?theme=dark&lang=en&redirect=%2Fapp%3Fx%3D1");
  });

  it("works with an absolute signInUrl", async () => {
    const assign = spyNavigation();
    locate("/app");
    const context = signedOutContext({ publicConfig: { ...CONFIG, signInUrl: "https://auth.example.com/login" } }).value;
    await mountWith(context, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledWith("https://auth.example.com/login?redirect=%2Fapp");
  });

  it("at a location the redirect rule refuses (//x) navigates with no redirect parameter", async () => {
    const assign = spyNavigation();
    locate("//x");
    expect(window.location.pathname).toBe("//x");
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/sign-in");
  });

  it("with a refused location and a signInUrl query keeps the query alone", async () => {
    const assign = spyNavigation();
    locate("//x/y");
    const context = signedOutContext({ publicConfig: { ...CONFIG, signInUrl: "/sign-in?theme=dark" } }).value;
    await mountWith(context, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledWith("/sign-in?theme=dark");
  });

  it("with a backslash after the start of the query (/a?x=\\y) navigates with no redirect parameter", async () => {
    const assign = spyNavigation();
    locate("/a?x=\\y");
    expect(window.location.search).toBe("?x=\\y");
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/sign-in");
  });

  it("at a path starting /\\x navigates with no redirect parameter", async () => {
    const assign = spyNavigation();
    locate("/\\x");
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/sign-in");
  });

  it("at a location longer than 2,048 characters navigates with no redirect parameter", async () => {
    const assign = spyNavigation();
    locate(`/${"a".repeat(2_100)}`);
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledWith("/sign-in");
  });

  it("at a location of exactly 2,048 characters sends it", async () => {
    const assign = spyNavigation();
    const path = `/${"a".repeat(2_047)}`;
    locate(path);
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    expect(assign).toHaveBeenCalledWith(`/sign-in?redirect=${encodeURIComponent(path)}`);
  });

  it("does nothing while signed in", async () => {
    const assign = spyNavigation();
    const tab = await mountWith(makeContext().value, () => createElement(RedirectToSignIn));
    await tab.setContext({ ...makeContext().value });
    expect(assign).not.toHaveBeenCalled();
  });

  it("does nothing while the provider is loading, then navigates once when it settles signed out", async () => {
    const assign = spyNavigation();
    locate("/app");
    const tab = await mountWith(makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value, () => createElement(RedirectToSignIn));
    expect(assign).not.toHaveBeenCalled();
    await tab.setContext(signedOutContext().value);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("navigates only once however often the context changes", async () => {
    const assign = spyNavigation();
    const tab = await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    await tab.setContext(signedOutContext().value);
    await tab.setContext(signedOutContext({ identityChanged: true }).value);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("navigates only once under StrictMode's repeated effects", async () => {
    const assign = spyNavigation();
    await mountWith(signedOutContext().value, () => createElement(StrictMode, null, createElement(RedirectToSignIn)));
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("never sends an address that starts with // or /\\", async () => {
    const assign = spyNavigation();
    locate("//evil.example/x");
    await mountWith(signedOutContext().value, () => createElement(RedirectToSignIn));
    for (const [url] of assign.mock.calls) expect(url).not.toContain("evil");
  });

  it("does nothing while this tab's own sign-out navigates (signingOut), and navigates if the context then says otherwise", async () => {
    const assign = spyNavigation();
    const tab = await mountWith(signedOutContext({ signingOut: true }).value, () => createElement(RedirectToSignIn));
    expect(assign).not.toHaveBeenCalled();
    await tab.setContext(signedOutContext().value);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("with the real provider: signing out on a page that renders it navigates only to afterSignOutUrl (ARC-0151)", async () => {
    locate("/protected");
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    let signOut: (() => Promise<void>) | undefined;
    function Page(): null {
      signOut = useAuth().signOut;
      return null;
    }
    await mountProvided(() => createElement("div", null, createElement(Page), createElement(RedirectToSignIn)), { initialState: signedIn(makeToken({ ttl: 300 })) });
    server.current.reply(ok({}));
    await inAct(async () => signOut?.());
    await settle();
    expect(assign.mock.calls).toEqual([[CONFIG.afterSignOutUrl]]);
  });

  it("renders nothing on a server and does not navigate", () => {
    const assign = spyNavigation();
    const html = renderToString(createElement(AuthContext.Provider, { value: signedOutContext().value }, createElement(RedirectToSignIn)));
    expect(html).toBe("");
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("SignInButton", () => {
  it("renders an unstyled button of type button with the localized label", async () => {
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton));
    expect(tab.container.innerHTML).toBe('<button type="button">Sign in with GitHub</button>');
  });

  it("with exactly one provider in the config, provider can be left out", async () => {
    const assign = spyNavigation();
    locate("/app?x=1");
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton));
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start?redirect=%2Fapp%3Fx%3D1");
  });

  it("a click is a top-level navigation to {basePath}/{provider}/start with the redirect from the current path and query", async () => {
    const assign = spyNavigation();
    locate("/docs/page?tab=2#anchor");
    const context = signedOutContext({ publicConfig: TWO_PROVIDERS }).value;
    const tab = await mountWith(context, () => createElement(SignInButton, { provider: "gitlab" }));
    expect(tab.container.textContent).toBe("Sign in with GitLab");
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/api/auth/gitlab/start?redirect=%2Fdocs%2Fpage%3Ftab%3D2");
  });

  it("uses the redirect prop when given", async () => {
    const assign = spyNavigation();
    locate("/ignored");
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton, { redirect: "/dashboard?welcome=1" }));
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start?redirect=%2Fdashboard%3Fwelcome%3D1");
  });

  it("works out the default redirect at click time, not at render", async () => {
    const assign = spyNavigation();
    locate("/first");
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton));
    locate("/second?n=2");
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start?redirect=%2Fsecond%3Fn%3D2");
  });

  it("at a location the redirect rule refuses, navigates with no redirect parameter", async () => {
    const assign = spyNavigation();
    locate("//x");
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton));
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start");
  });

  it("with a backslash after the start of the query (/a?x=\\y), the default redirect is left out", async () => {
    const assign = spyNavigation();
    locate("/a?x=\\y");
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton));
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start");
  });

  it("at a path starting /\\x, the default redirect is left out", async () => {
    const assign = spyNavigation();
    locate("/\\x");
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton));
    await act(async () => tab.container.querySelector("button")?.click());
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start");
  });

  it("throws at render for a provider that is not in the public config, naming it", () => {
    const render = (): string =>
      renderToString(createElement(AuthContext.Provider, { value: signedOutContext().value }, createElement(SignInButton, { provider: "gitlab" })));
    expect(render).toThrow(/gitlab/);
    expect(render).toThrow(/not in the public config/);
  });

  it("throws at render when provider is left out and the config lists more than one", () => {
    const render = (): string =>
      renderToString(createElement(AuthContext.Provider, { value: signedOutContext({ publicConfig: TWO_PROVIDERS }).value }, createElement(SignInButton)));
    expect(render).toThrow(/provider/);
  });

  it("throws at render when provider is left out and the config lists none", () => {
    const render = (): string =>
      renderToString(createElement(AuthContext.Provider, { value: signedOutContext({ publicConfig: { ...CONFIG, providers: [] } }).value }, createElement(SignInButton)));
    expect(render).toThrow(/provider/);
  });

  it("runs the caller's onClick first, and preventDefault stops the navigation", async () => {
    const assign = spyNavigation();
    const order: string[] = [];
    assign.mockImplementation(() => {
      order.push("navigate");
    });
    const tab = await mountWith(signedOutContext().value, () =>
      createElement(SignInButton, {
        onClick: () => {
          order.push("onClick");
        },
      }),
    );
    await act(async () => tab.container.querySelector("button")?.click());
    expect(order).toEqual(["onClick", "navigate"]);

    order.length = 0;
    const blocked = await mountWith(signedOutContext().value, () =>
      createElement(SignInButton, {
        onClick: (event) => {
          order.push("onClick");
          event.preventDefault();
        },
      }),
    );
    await act(async () => blocked.container.querySelector("button")?.click());
    expect(order).toEqual(["onClick"]);
  });

  it("shows the children instead of the label, and passes the standard button attributes", async () => {
    const tab = await mountWith(signedOutContext().value, () =>
      createElement(SignInButton, { className: "mine", "aria-label": "go", id: "b1", disabled: true }, createElement("b", null, "Go")),
    );
    const button = tab.container.querySelector("button");
    expect(button?.outerHTML).toBe('<button class="mine" aria-label="go" id="b1" disabled="" type="button"><b>Go</b></button>');
  });

  it("is type button even when the caller passes another type", async () => {
    const tab = await mountWith(signedOutContext().value, () => createElement(SignInButton, { type: "submit" } as never));
    expect(tab.container.querySelector("button")?.getAttribute("type")).toBe("button");
  });

  it("takes its label from the localization override, with the provider's label as the placeholder", async () => {
    const context = signedOutContext({ localization: { signInWith: "Anmelden mit {provider}" } }).value;
    const tab = await mountWith(context, () => createElement(SignInButton));
    expect(tab.container.textContent).toBe("Anmelden mit GitHub");
  });

  it("renders the same markup on a server as in the browser", async () => {
    const context = signedOutContext().value;
    const html = renderToString(createElement(AuthContext.Provider, { value: context }, createElement(SignInButton)));
    const tab = await mountWith(context, () => createElement(SignInButton));
    expect(html).toBe('<button type="button">Sign in with GitHub</button>');
    expect(tab.container.innerHTML).toBe(html);
    expect(FIRST.label).toBe("GitHub");
  });
});

describe("SignOutButton", () => {
  it("renders an unstyled button of type button with the localized label", async () => {
    const tab = await mountWith(makeContext().value, () => createElement(SignOutButton));
    expect(tab.container.innerHTML).toBe('<button type="button">Sign out</button>');
  });

  it("calls the context's signOut and is disabled while the call is in flight", async () => {
    const ctx = makeContext();
    let finish: () => void = () => undefined;
    ctx.signOut.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const tab = await mountWith(ctx.value, () => createElement(SignOutButton));
    const button = tab.container.querySelector("button") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(ctx.signOut).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => button.click());
    expect(ctx.signOut).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await settle();
    expect(button.disabled).toBe(false);
  });

  it("two clicks inside one act call signOut once", async () => {
    const ctx = makeContext();
    ctx.signOut.mockImplementation(() => new Promise<void>(() => undefined));
    const tab = await mountWith(ctx.value, () => createElement(SignOutButton));
    const button = tab.container.querySelector("button") as HTMLButtonElement;
    await act(async () => {
      button.click();
      button.click();
    });
    expect(ctx.signOut).toHaveBeenCalledTimes(1);
  });

  it("on success the button is enabled again and onError is not called", async () => {
    const ctx = makeContext();
    const onError = vi.fn();
    const tab = await mountWith(ctx.value, () => createElement(SignOutButton, { onError }));
    const button = tab.container.querySelector("button") as HTMLButtonElement;
    await act(async () => button.click());
    await settle();
    expect(ctx.signOut).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it("on a rejection enables the button again, calls onError with the error and throws nothing into React", async () => {
    const ctx = makeContext();
    const failure = new Error("signOut: the server answered 503, so nothing was signed out");
    ctx.signOut.mockRejectedValue(failure);
    const onError = vi.fn();
    const tab = await mountWith(ctx.value, () => createElement(SignOutButton, { onError }));
    const button = tab.container.querySelector("button") as HTMLButtonElement;
    await act(async () => button.click());
    await settle();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(button.disabled).toBe(false);
    expect(tab.container.querySelector("button")).toBe(button);
    await act(async () => button.click());
    await settle();
    expect(ctx.signOut).toHaveBeenCalledTimes(2);
  });

  it("on a rejection with no onError leaves no unhandled rejection and a usable button", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const ctx = makeContext();
      ctx.signOut.mockRejectedValue(new Error("nope"));
      const tab = await mountWith(ctx.value, () => createElement(SignOutButton));
      const button = tab.container.querySelector("button") as HTMLButtonElement;
      await act(async () => button.click());
      await settle();
      // Node reports an unhandled rejection after the microtask queue drains: wait on a real timer for it.
      vi.useRealTimers();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
      expect(button.disabled).toBe(false);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("runs the caller's onClick first, and preventDefault stops the sign-out", async () => {
    const ctx = makeContext();
    const order: string[] = [];
    ctx.signOut.mockImplementation(async () => {
      order.push("signOut");
    });
    const tab = await mountWith(ctx.value, () =>
      createElement(SignOutButton, {
        onClick: () => {
          order.push("onClick");
        },
      }),
    );
    await act(async () => tab.container.querySelector("button")?.click());
    await settle();
    expect(order).toEqual(["onClick", "signOut"]);

    const blockedCtx = makeContext();
    const blocked = await mountWith(blockedCtx.value, () => createElement(SignOutButton, { onClick: (event) => event.preventDefault() }));
    await act(async () => blocked.container.querySelector("button")?.click());
    expect(blockedCtx.signOut).not.toHaveBeenCalled();
  });

  it("stays disabled when the caller disables it, and takes the label from the localization override", async () => {
    const ctx = makeContext({ localization: { signOut: "Abmelden" } });
    const tab = await mountWith(ctx.value, () => createElement(SignOutButton, { disabled: true }));
    const button = tab.container.querySelector("button") as HTMLButtonElement;
    expect(button.textContent).toBe("Abmelden");
    expect(button.disabled).toBe(true);
  });

  it("an unmounted button sets no state when the call finishes", async () => {
    const ctx = makeContext();
    let finish: () => void = () => undefined;
    ctx.signOut.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const tab = await mountWith(ctx.value, () => createElement(SignOutButton));
    await act(async () => tab.container.querySelector("button")?.click());
    await tab.unmount();
    await act(async () => finish());
    await settle();
    expect(ctx.signOut).toHaveBeenCalledTimes(1);
  });
});

describe("markup", () => {
  it("carries no style attribute and no script in any control, in any state, in the browser or on a server", async () => {
    const everything = (): ReturnType<typeof createElement> =>
      createElement(
        "div",
        null,
        createElement(SignedIn, null, createElement("i", null, "in")),
        createElement(SignedOut, null, createElement("i", null, "out")),
        createElement(AuthLoading, null, createElement("i", null, "loading")),
        createElement(RedirectToSignIn),
        createElement(SignInButton),
        createElement(SignOutButton),
      );
    spyNavigation();
    for (const [, context] of STATES) {
      const value = context();
      const html = renderToString(createElement(AuthContext.Provider, { value }, everything()));
      expect(html).not.toMatch(/\sstyle=/);
      expect(html).not.toMatch(/<script/i);
      const tab = await mountWith(value, everything);
      expect(styled(tab.container)).toEqual([]);
      expect(tab.container.querySelectorAll("script")).toHaveLength(0);
      expect(tab.container.innerHTML).not.toMatch(/\sstyle=/);
      await tab.unmount();
    }
  });
});
