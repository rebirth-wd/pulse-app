import { API_VERSION } from "@rebirth-wd/shared";

export const TAG_NAME = "pulse-enquiry";

/**
 * Phase 3 skeleton. The real enquiry flow lands in Phase 5 (D6, D14).
 * Light-DOM children (the no-JS fallback <form>) stay visible through the default slot
 * until the element upgrades and renders its own UI.
 */
export class PulseEnquiry extends HTMLElement {
  connectedCallback(): void {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<slot></slot>`;
    this.dataset.apiVersion = API_VERSION;
  }
}

export function definePulseEnquiry(registry: CustomElementRegistry = customElements): void {
  if (!registry.get(TAG_NAME)) registry.define(TAG_NAME, PulseEnquiry);
}
