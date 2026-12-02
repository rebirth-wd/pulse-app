import type { SiteField } from "@rebirth-wd/shared";
import { describe, expect, it } from "vitest";
import { fromDrafts, preview, toDrafts } from "./values";

const f = (key: string, type: SiteField["type"]): SiteField => ({ key, label: key, type, required: false });
const fields = [f("title", "text"), f("body", "markdown"), f("count", "number"), f("price", "price"), f("open", "boolean"), f("photo", "image"), f("day", "date")];

describe("site content form values", () => {
  it("fills a form from stored values, with empty boxes for missing ones", () => {
    expect(toDrafts(fields, { title: "Hi", count: 3, price: 4950, open: true, photo: { url: "https://img.example/a.jpg", alt: "A" } })).toEqual({
      title: "Hi",
      body: "",
      count: "3",
      price: "49.50",
      open: true,
      photo: { url: "https://img.example/a.jpg", alt: "A" },
      day: "",
    });
    expect(toDrafts(fields, undefined)).toMatchObject({ open: false, photo: { url: "", alt: "" }, price: "" });
  });
  it("turns a form back into typed values", () => {
    expect(fromDrafts(fields, { title: "Hi", body: "", count: "1,200.5", price: "$45", open: false, photo: { url: " https://img.example/a.jpg ", alt: " A " }, day: "2026-12-24" })).toEqual({
      values: { title: "Hi", body: null, count: 1200.5, price: 4500, open: false, photo: { url: "https://img.example/a.jpg", alt: "A" }, day: "2026-12-24" },
      problems: {},
    });
    expect(fromDrafts(fields, { title: "", body: "", count: "", price: "", open: false, photo: { url: "", alt: "left over" }, day: "" }).values).toEqual({ title: null, body: null, count: null, price: null, open: false, photo: null, day: null });
  });
  it("says so when a number or price is not one", () => {
    expect(fromDrafts(fields, { ...toDrafts(fields, undefined), count: "lots", price: "cheap" }).problems).toEqual({ count: "Enter a number.", price: "Enter a price like 45 or 45.50, or leave it empty." });
  });
  it("previews simple values only", () => {
    expect([preview("Hi"), preview(3), preview(true), preview(null), preview({ url: "x", alt: "y" })]).toEqual(["Hi", "3", "Yes", "", ""]);
  });
});
