// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// TST-0091, UserProfile showing the signed-in user's own id (REQ-0098): small monospace text with a copy control on its
// row, which copies the id and says so for a moment.

import { describe, expect, it, vi } from "vitest";

import { UserProfile } from "../../src/components/index.js";
import { act } from "react";
import { click, installComponents, loadedProfile, makeContext, mount } from "./setup.js";

installComponents();

describe("UserProfile and the user's own id", () => {
  it("shows the signed-in user's id under the name, with a copy control on its row", async () => {
    loadedProfile();
    const tab = await mount(UserProfile, makeContext({ userId: "k1gh5o9p3p7e1r5h9o3p7p1e5r9g3r7a", user: { id: "k1gh5o9p3p7e1r5h9o3p7p1e5r9g3r7a", name: "Grace Hopper", picture: null } }).value);
    const line = tab.container.querySelector(".evo-profile-id") as HTMLElement;
    expect(line.textContent).toBe("IDk1gh5o9p3p7e1r5h9o3p7p1e5r9g3r7a");
    expect(line.closest(".evo-profile-header")).not.toBeNull();
    expect(line.querySelector("button.evo-copy-button")?.getAttribute("aria-label")).toBe("Copy user id");
  });

  it("the copy control writes the id to the clipboard and says Copied, then returns", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    loadedProfile();
    const tab = await mount(UserProfile);
    const copy = tab.container.querySelector("button.evo-copy-button") as HTMLElement;
    await click(copy);
    expect(writeText).toHaveBeenCalledWith("user_a");
    expect(copy.getAttribute("aria-label")).toBe("Copied");
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(copy.getAttribute("aria-label")).toBe("Copy user id");
  });
});
