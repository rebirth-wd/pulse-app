const WIDGET_SRC = "https://rebirth-pulse-api.alexharris0079.workers.dev/widget/v1/pulse.js";

/** The snippet a business pastes into its website. The inner form is the site's own, kept as the fallback (D6). */
export const embedCode = (siteKey: string) =>
  `<script type="module" src="${WIDGET_SRC}"></script>\n<pulse-enquiry site-key="${siteKey}">\n  <form method="post" action="/api/contact">…your fallback form…</form>\n</pulse-enquiry>`;
