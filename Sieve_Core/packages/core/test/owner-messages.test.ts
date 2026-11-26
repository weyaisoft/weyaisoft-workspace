// The owner's real messages, labelled (#559): the regression set every change to the read-back judge, the hold or a
// gate is scored on (tools/score-owner-messages.mjs, live). Here only that the set is well formed and holds no secret.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readbackStats } from "../src/parts/readback.js";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { redact } from "../src/parts/record.js";

const here = dirname(fileURLToPath(import.meta.url));
const { cases } = JSON.parse(readFileSync(join(here, "owner-messages.json"), "utf8")) as { cases: { id: string; reply: string; owner: string; label: string; why: string }[] };
const LABELS = ["confirm", "order", "readback", "question", "aside", "other"];

describe("the owner's labelled messages", () => {
  it("has every case well formed, each id once, each label one of the six", () => {
    expect(cases.length).toBeGreaterThan(200);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      expect(typeof c.owner === "string" && c.owner.length > 0, c.id).toBe(true);
      expect(typeof c.reply, c.id).toBe("string");
      expect(LABELS, c.id).toContain(c.label);
    }
  });

  it("sieve check's figure counts each read-back asked once, and the clear orders, in the session logged last", () => {
    const root = mkdtempSync(join(tmpdir(), "sieve-rbstats-"));
    try {
      const log = (session: string, lines: object[]) => {
        mkdirSync(join(root, session), { recursive: true });
        writeFileSync(join(root, session, "judged.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      };
      log("old", [{ waits: true }]);
      utimesSync(join(root, "old", "judged.jsonl"), new Date(2000, 0, 1), new Date(2000, 0, 1));
      log("new", [
        { waits: true, told: "Read-back: ..." },
        { waits: true, told: "still waits" },
        { waits: false, told: "The owner confirmed your read-back." },
        { waits: false, told: "The owner gave a clear order: do it now" },
        { waits: true, told: "Read-back: ..." },
      ]);
      expect(readbackStats(root)).toEqual({ session: "new", owner: 5, asked: 2, orders: 1 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("holds nothing Sieve's own redaction would take out", () => {
    const config = loadConfig(join(here, ".."), {});
    for (const c of cases) {
      expect(redact(config, c.owner), c.id).toBe(c.owner);
      expect(redact(config, c.reply), c.id).toBe(c.reply);
    }
  });
});
