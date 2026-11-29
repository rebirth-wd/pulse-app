import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { capturePlanChoice, clearPlanChoice, peekPlanChoice } from "./plan-choice";

describe("plan choice carried from the marketing site", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("remembers a plan that can be chosen and forgets it when cleared", () => {
    capturePlanChoice("?plan=leads");
    expect(peekPlanChoice()).toBe("leads");
    capturePlanChoice(""); // a later page load without ?plan keeps the choice
    expect(peekPlanChoice()).toBe("leads");
    clearPlanChoice();
    expect(peekPlanChoice()).toBeNull();
  });

  it("ignores plans nobody can pick themselves and junk values", () => {
    for (const q of ["?plan=managed", "?plan=enterprise", "?plan=", "?plan=%3Cscript%3E"]) capturePlanChoice(q);
    expect(peekPlanChoice()).toBeNull();
  });

  it("works when storage is blocked", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => capturePlanChoice("?plan=leads")).not.toThrow();
    expect(peekPlanChoice()).toBeNull();
    expect(() => clearPlanChoice()).not.toThrow();
  });
});
