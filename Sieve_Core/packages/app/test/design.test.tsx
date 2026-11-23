// @vitest-environment jsdom
// The app's redesign (owner approved, 2026-11-23): the layer stack beside every setting, rule, pattern, skill and
// extension, which says which layer a value counts from; and the health strip at the top of every page.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionRow } from "../src/server/types.js";
import { slug, tabFromHash } from "../src/ui/App.js";
import { HealthView } from "../src/ui/Health.js";
import { LayerStack, LayersContext } from "../src/ui/LayerStack.js";
import { SettingsView } from "../src/ui/views/Settings.js";

afterEach(cleanup);

const LAYERS = ["core", "extension:guards", "user", "repo"];

describe("the layer stack", () => {
  it("draws every layer as a tray, core at the bottom, and marks the one the value counts from", () => {
    const { container } = render(
      <LayersContext.Provider value={LAYERS}>
        <LayerStack from={["core", "repo"]} />
      </LayersContext.Provider>,
    );
    expect(screen.getByRole("img", { name: "Set in repo, over core" })).toBeTruthy();
    const trays = [...container.querySelectorAll(".tray")].map((t) => t.className);
    expect(trays).toEqual(["tray decided", "tray", "tray", "tray held"]); // repo on top, core at the bottom
    expect(container.querySelector(".stack-name")!.textContent).toBe("repo");
  });

  it("names an extension's layer by the extension, takes the decided layer when one is given, and works with no layers known", () => {
    const { container, rerender } = render(
      <LayersContext.Provider value={LAYERS}>
        <LayerStack from={["extension:guards"]} />
      </LayersContext.Provider>,
    );
    expect(container.querySelector(".stack-name")!.textContent).toBe("guards");
    rerender(
      <LayersContext.Provider value={LAYERS}>
        <LayerStack from={["core"]} decided="repo" />
      </LayersContext.Provider>,
    );
    expect(screen.getByRole("img", { name: "Set in repo, over core" })).toBeTruthy();
    rerender(<LayerStack from={["core"]} />);
    expect(container.querySelectorAll(".tray")).toHaveLength(1);
  });

  it("stands beside each setting in place of a plain label", () => {
    render(
      <LayersContext.Provider value={LAYERS}>
        <SettingsView
          data={{
            settings: [{ path: "settings.readback.timeout", value: "5", layer: "repo" }],
            hooksLines: [],
            removed: [],
            repo: { dir: "/r/.sieve/config", settings: {}, hooks: {} },
            hooks: { command: null, events: [] },
          }}
          onSave={vi.fn()}
        />
      </LayersContext.Provider>,
    );
    expect(screen.getByRole("img", { name: "Set in repo" })).toBeTruthy();
  });
});

describe("page addresses", () => {
  it("gives each page an address of its own, and opens the first page for an unknown one", () => {
    expect(slug("Settings & hooks")).toBe("settings-hooks");
    expect(tabFromHash("#settings-hooks")).toBe("Settings & hooks");
    expect(tabFromHash("#extensions")).toBe("Extensions");
    expect(tabFromHash("#nothing")).toBe("Buckets");
    expect(tabFromHash("")).toBe("Buckets");
  });
});

describe("the health strip", () => {
  const guards: ExtensionRow = {
    name: "guards",
    what: "Stops what the hard rules forbid.",
    enabled: true,
    source: "shipped",
    dir: "/x",
    switchedBy: "repo",
    problems: [],
    metrics: [{ name: "calls stopped", value: 3, what: "Every stop." }],
  };

  it("says whether the files are valid and gives each switched-on extension's first number, each opening its page", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<HealthView check={{ problems: [], warnings: [], layers: ["core", "repo"] }} extensions={{ extensions: [guards, { ...guards, name: "evidence", enabled: false }] }} onOpen={onOpen} />);
    expect(screen.getByText("Files valid")).toBeTruthy();
    expect(screen.getByText("guards: calls stopped")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.queryByText(/evidence/)).toBeNull();
    fireEvent.click(screen.getByText("guards: calls stopped"));
    expect(onOpen).toHaveBeenCalledWith("Extensions");
    rerender(<HealthView check={{ problems: ["a", "b"], warnings: ["w"], layers: ["core"] }} extensions={{ extensions: [] }} onOpen={onOpen} />);
    expect(screen.getByText("2 problems")).toBeTruthy();
    expect(screen.getByText("and 1 warning")).toBeTruthy();
    expect(screen.getByText("extensions on here")).toBeTruthy();
    fireEvent.click(screen.getByText("2 problems"));
    expect(onOpen).toHaveBeenCalledWith("Check");
  });
});
