import { describe, expect, it } from "vitest";
import { axisTop, change, dayLabel } from "./math";

describe("axisTop", () => {
  it("rounds up to a tidy number that divides into four", () => {
    expect([0, 3, 5, 9, 37, 40, 41, 120, 999, 12_345].map(axisTop)).toEqual([4, 4, 8, 10, 40, 40, 80, 200, 1000, 20_000]);
    for (const n of [1, 7, 63, 250, 4999, 87_000]) expect(axisTop(n)).toBeGreaterThanOrEqual(n);
  });
});

describe("change", () => {
  it("describes a rise, a fall and no change, and stays silent without a fair comparison", () => {
    expect(change(112, 100)).toEqual({ text: "Up 12%", direction: "up" });
    expect(change(97, 100)).toEqual({ text: "Down 3%", direction: "down" });
    expect(change(100, 100)).toEqual({ text: "No change", direction: "flat" });
    expect(change(0, 0)).toEqual({ text: "No change", direction: "flat" });
    expect(change(5, 0)).toBeNull(); // a rise from nothing has no percentage
    expect(change(5, null)).toBeNull();
  });
});

describe("dayLabel", () => {
  it("prints the stored day, not the viewer's local one", () => {
    expect(dayLabel("2026-11-01")).toBe("1 Nov");
    expect(dayLabel("2026-11-01", "long")).toMatch(/^Sun,? 1 November$/) // the comma depends on the ICU version;
  });
});
