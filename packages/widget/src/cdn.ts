/**
 * CDN entry (served by the API Worker at /widget/v1/pulse.js). One tag does everything:
 *   <script type="module" src="https://<api>/widget/v1/pulse.js"></script>
 * Records the page in the local journey (no network) and defines <pulse-enquiry>. The API base
 * defaults to the origin the script was loaded from.
 */
import { definePulseEnquiry, DEFAULT_API_BASE, PulseEnquiry, TAG_NAME } from "./element";
import { trackJourney } from "./journey";

const origin = (() => {
  try {
    return new URL(import.meta.url).origin;
  } catch {
    return DEFAULT_API_BASE;
  }
})();

class CdnPulseEnquiry extends PulseEnquiry {
  override connectedCallback() {
    if (!this.hasAttribute("api-base")) this.setAttribute("api-base", origin);
    super.connectedCallback();
  }
}

trackJourney();
if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, CdnPulseEnquiry);
export { definePulseEnquiry };
