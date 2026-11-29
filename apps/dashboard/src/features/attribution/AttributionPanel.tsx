import type { DashboardEnquiryDetail } from "@rebirth-wd/shared";
import { useId } from "react";
import { useAsync, useExtraClients } from "../../lib/api";

/** Attribution, in the lead drawer: where this enquiry came from. Pages show only if the visitor allowed tracking. */
export function AttributionPanel({ lead }: { lead: DashboardEnquiryDetail; onChanged(): void }) {
  const { features } = useExtraClients();
  const id = useId();
  const state = useAsync(() => features.enquiryAttribution(lead.id), [lead.id]);
  const a = state.data?.attribution;
  return (
    <section aria-labelledby={`${id}-h`} data-feature="attribution">
      <h3 id={`${id}-h`}>Source</h3>
      {state.loading && !state.data ? <p role="status">Loading…</p> : null}
      {state.error ? <p className="ds-lead__meta">Couldn't load the source.</p> : null}
      {state.data && !a ? <p className="ds-lead__meta">No source recorded. This lead arrived before source tracking was switched on, or it is still being worked out.</p> : null}
      {a ? (
        <dl className="ds-facts">
          <dt>Source</dt>
          <dd>{a.label}</dd>
          {a.campaign ? (
            <>
              <dt>Campaign</dt>
              <dd>{a.campaign}</dd>
            </>
          ) : null}
          {a.referrer ? (
            <>
              <dt>Referring site</dt>
              <dd>{a.referrer}</dd>
            </>
          ) : null}
          {a.landingPage ? (
            <>
              <dt>Landing page</dt>
              <dd>{a.landingPage}</dd>
            </>
          ) : null}
          <dt>Pages viewed</dt>
          <dd>{a.pages.length ? a.pages.join(" → ") : a.trackingConsent ? "None recorded" : "Not recorded: the visitor did not allow website tracking"}</dd>
        </dl>
      ) : null}
    </section>
  );
}
