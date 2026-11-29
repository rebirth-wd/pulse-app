import { describe, expect, it } from "vitest";
import { definePulseEnquiry, TAG_NAME } from "./index";

describe("<pulse-enquiry>", () => {
  it("registers once and attaches an open shadow root that slots the fallback form", () => {
    definePulseEnquiry();
    definePulseEnquiry(); // idempotent
    document.body.innerHTML = `<${TAG_NAME}><form id="fallback"></form></${TAG_NAME}>`;
    const el = document.querySelector(TAG_NAME)!;
    expect(el.shadowRoot).not.toBeNull();
    expect(el.shadowRoot!.mode).toBe("open");
    expect(el.shadowRoot!.querySelector("slot")).not.toBeNull();
    expect(el.querySelector("#fallback")).not.toBeNull();
    expect((el as HTMLElement).dataset.apiVersion).toBe("v1");
  });
});
