// The identity rule on its own (atlas/identity.ts), rewritten from the reference's contract (reference-2026-11-20,
// experiment/sematlas44/sa_identity.py, `resolve` and `_in_place`). These cases show what the rule does in one jump;
// the map (atlas.test.ts) applies it after every change.
import { describe, expect, it } from "vitest";
import { key, resolve, type Stored } from "../src/atlas/identity.js";
import type { Unit } from "../src/atlas/units.js";

const unit = (name: string, body: string[], extra: Partial<Unit> = {}): Unit => ({ name, short: name.split(".").pop() as string, kind: "function", span: [1, body.length + 1], body, ...extra });
const stored = (name: string, body: string[], extra: Partial<Stored> = {}): Stored => ({ path: "a.ts", name, short: name.split(".").pop() as string, body, ...extra });
const after = (entries: [string, Unit[]][]) => new Map(entries);
const never = () => false;
const BODY = ["const a = 1;", "const b = a + 2;", "const c = b * 3;", "return c - 4;"];

describe("the identity rule in one jump", () => {
  it("loses an edit followed by a renaming move when both are judged against the unit as first stored (the reference's EM case)", () => {
    const edited = ["const a = 1;", "const b = a + 5;", "const c = b * 7;", "return c - 4;"];
    const answer = resolve(stored("f", BODY), new Set([key("a.ts", "f")]), after([["b.ts", [unit("g", edited)]]]), never);
    expect(answer.status).toBe("lost");
  });

  it("follows the same two steps when each is judged against the step before it", () => {
    const edited = ["const a = 1;", "const b = a + 5;", "const c = b * 7;", "return c - 4;"];
    const first = resolve(stored("f", BODY), new Set([key("a.ts", "f")]), after([["a.ts", [unit("f", edited)]]]), never);
    expect(first).toMatchObject({ status: "unit", how: "in_place" });
    const second = resolve(stored("f", edited), new Set([key("a.ts", "f")]), after([["b.ts", [unit("g", edited)]]]), never);
    expect(second).toMatchObject({ status: "unit", how: "repair", found: { path: "b.ts" } });
  });

  it("never re-attaches an id by a share of lines alone, without the name (the reference's RP2)", () => {
    const most = [...BODY.slice(0, 3), "return 0;"];
    expect(resolve(stored("f", BODY), new Set([key("a.ts", "f")]), after([["a.ts", [unit("other", most)]]]), never).status).toBe("lost");
  });

  it("lets a unit in place that keeps most of its lines carry on; a part taken out of it is new (the owner's D2)", () => {
    // Keeps 75% (under the 80% a split needs to be ruled out) while a new unit holds 50%: without D2 this is a split.
    const kept = BODY.slice(0, 3);
    const answer = resolve(stored("f", BODY), new Set([key("a.ts", "f")]), after([["a.ts", [unit("f", kept), unit("part", BODY.slice(2))]]]), never);
    expect(answer).toMatchObject({ status: "unit", how: "in_place" });
    const notInPlace = resolve(stored("f", BODY), new Set([key("a.ts", "f")]), after([["b.ts", [unit("f", kept), unit("part", BODY.slice(2))]]]), never);
    expect(notInPlace.status).toBe("ambiguous");
  });

  it("says a split is ambiguous when the unit in place keeps under most of its lines and new code holds the rest", () => {
    const answer = resolve(stored("f", BODY), new Set([key("a.ts", "f")]), after([["a.ts", [unit("f", BODY.slice(0, 2)), unit("rest", BODY.slice(2))]]]), never);
    expect(answer.status).toBe("ambiguous");
  });

  it("says two identical same-named units in one file can't be told apart (a copy), never a pick", () => {
    const twin = unit("h", BODY, { nth: { i: 1, n: 2, siblings: [BODY] } });
    const answer = resolve(
      stored("h", BODY, { nth: { i: 1, n: 2, siblings: [BODY] } }),
      new Set([key("a.ts", "h")]),
      after([["a.ts", [twin, unit("h", BODY), unit("h", BODY)]]]),
      never,
    );
    expect(answer.status).toBe("ambiguous");
  });

  it("follows a method under its class's new name first", () => {
    const answer = resolve(
      stored("Box.add", BODY, { parentAt: { path: "a.ts", name: "Crate" } }),
      new Set([key("a.ts", "Box"), key("a.ts", "Box.add")]),
      after([["a.ts", [unit("Crate", ["x", "y"]), unit("Crate.add", BODY)]]]),
      never,
    );
    expect(answer).toMatchObject({ status: "unit", found: { unit: { name: "Crate.add" } } });
  });
});
