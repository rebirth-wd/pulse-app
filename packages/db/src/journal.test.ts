/**
 * Guards a drizzle trap: its migrator silently SKIPS a journal entry whose `when` is not newer than the last
 * migration already applied. With several branches adding migrations, a later-merged one with an older timestamp
 * would never run in production. So: entries must be in order, with strictly increasing `when`, one SQL file each.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL("../migrations/", import.meta.url);
const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", dir), "utf8")) as { entries: Array<{ idx: number; when: number; tag: string }> };

describe("migration journal", () => {
  it("is numbered in order with strictly increasing timestamps", () => {
    journal.entries.forEach((e, i) => {
      expect(e.idx, e.tag).toBe(i);
      expect(e.tag.startsWith(String(i).padStart(4, "0") + "_"), e.tag).toBe(true);
      if (i > 0) expect(e.when, `${e.tag} must be newer than ${journal.entries[i - 1]!.tag}`).toBeGreaterThan(journal.entries[i - 1]!.when);
    });
  });

  it("has one SQL file per entry", () => {
    for (const e of journal.entries) expect(existsSync(new URL(`${e.tag}.sql`, dir)), e.tag).toBe(true);
  });
});
