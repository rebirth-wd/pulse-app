import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "./App";

describe("App", () => {
  it("renders the dashboard heading inside a landmark", () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain("<main");
    expect(html).toContain("<h1>Rebirth Pulse</h1>");
    expect(html).toContain("API v1");
  });
});
