// @vitest-environment jsdom
// The app's Extensions page (owner, 2026-11-22: optional parts outside the core, switched on or off per repo): every
// extension Sieve knows here with a switch for this repo, and the numbers each switched-on extension counts (owner,
// 2026-11-22). The API behind it is tested in extensions-api.test.ts, in Node: this page's environment can't load an
// extension's code from a temporary folder.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionRow } from "../src/server/types.js";
import { ExtensionsView } from "../src/ui/views/Extensions.js";

const demo: ExtensionRow = {
  name: "demo",
  what: "A demo extension.",
  enabled: false,
  source: "path",
  dir: "/x/ext-demo",
  switchedBy: "repo",
  problems: [],
  metrics: null,
};

afterEach(cleanup);

describe("the Extensions page", () => {
  it("shows each extension with a switch", () => {
    const onToggle = vi.fn();
    render(<ExtensionsView data={{ extensions: [demo] }} onToggle={onToggle} />);
    expect(screen.getByText("A demo extension.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("demo off"));
    expect(onToggle).toHaveBeenCalledWith("demo", true);
  });

  it("shows a switched-on extension's numbers, with what each counts, and a problem reading them", () => {
    const on = { ...demo, enabled: true, metrics: [{ name: "notes shown", value: 7, what: "Each note before a message." }] };
    const { rerender } = render(<ExtensionsView data={{ extensions: [on] }} onToggle={vi.fn()} />);
    expect(screen.getByText("notes shown")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByTitle("Each note before a message.")).toBeTruthy();
    rerender(<ExtensionsView data={{ extensions: [{ ...on, metrics: [], metricsProblem: "its numbers failed: broken" }] }} onToggle={vi.fn()} />);
    expect(screen.getByText(/its numbers failed: broken/)).toBeTruthy();
  });
});
