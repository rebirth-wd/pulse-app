import { describe, expect, it } from "vitest";
import { formatPrice, parsePrice, priceInput } from "./price";

describe("price", () => {
  it("parses dollars into cents and refuses anything unclear", () => {
    expect(parsePrice("45")).toBe(4500);
    expect(parsePrice(" $45.50 ")).toBe(4550);
    expect(parsePrice("1,200")).toBe(120_000);
    expect(parsePrice("0.07")).toBe(7);
    expect(parsePrice("")).toBeNull();
    for (const bad of ["abc", "45.505", "-5", "4 5 a", "1e3"]) expect(parsePrice(bad)).toBeUndefined();
  });
  it("formats cents and round-trips through the input", () => {
    expect(formatPrice(4500)).toBe("$45");
    expect(formatPrice(4550)).toBe("$45.50");
    expect(priceInput(null)).toBe("");
    expect(parsePrice(priceInput(4550))).toBe(4550);
    expect(parsePrice(priceInput(120_000))).toBe(120_000);
  });
});
