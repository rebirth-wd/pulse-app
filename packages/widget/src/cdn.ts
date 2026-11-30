/**
 * CDN entry (served by the API Worker at /widget/v1/pulse.js). One tag does everything:
 *   <script type="module" src="https://<api>/widget/v1/pulse.js"></script>
 * Records the page in the local journey (no network) and defines <pulse-enquiry> and <pulse-consent>.
 * The API base defaults to the origin the script was loaded from. <pulse-consent> is defined first, so a
 * page that has one stores nothing optional until the visitor has chosen.
 */
import { CONSENT_TAG_NAME, definePulseConsent, PulseConsent } from "./consent";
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

class CdnPulseConsent extends PulseConsent {
  override connectedCallback() {
    if (!this.hasAttribute("api-base")) this.setAttribute("api-base", origin);
    super.connectedCallback();
  }
}

if (!customElements.get(CONSENT_TAG_NAME)) customElements.define(CONSENT_TAG_NAME, CdnPulseConsent);
trackJourney();
if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, CdnPulseEnquiry);
export { definePulseEnquiry, definePulseConsent };
