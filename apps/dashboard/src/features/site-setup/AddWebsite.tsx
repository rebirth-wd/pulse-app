import { PulseApiError, SiteCreate, type DashboardSite } from "@rebirth-wd/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CopyCode } from "../../lib/CopyCode";
import { useApi, useMe, useReloadMe } from "../../lib/api";
import { embedCode } from "../../lib/embed";
import { navigate } from "../../lib/router";
import "./site-setup.css";

type Errors = Partial<Record<"website" | "notifyEmail" | "_", string>>;

/**
 * "Add your website" (D42). Shown in place of the enquiry pages while a business with the enquiry tracker has no
 * website connected: one address (and the alert email, if we have none) creates the site, its key and a starter
 * form, then the embed code is shown once more before the leads inbox opens.
 */
export function AddWebsite() {
  const api = useApi();
  const me = useMe();
  const reloadMe = useReloadMe();
  const id = useId();
  const [website, setWebsite] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState<DashboardSite>();
  const doneRef = useRef<HTMLHeadingElement>(null);
  const needsEmail = !me.tenant.hasNotifyEmail;
  useEffect(() => {
    if (site) doneRef.current?.focus();
  }, [site]);

  if (site) {
    const key = site.keys[0]!;
    return (
      <div className="pulse-site-setup pulse-stack">
        <h1 className="ds-heading" tabIndex={-1} ref={doneRef}>
          {site.name} is connected
        </h1>
        <p role="status">
          One step left: paste this code into your website where the enquiry form should appear. Enquiries from {site.allowedOrigins.map((o) => o.replace(/^https?:\/\//, "")).join(" and ")} then
          land in your leads.
        </p>
        <CopyCode code={embedCode(key)} label="Copy embed code" />
        <p className="ds-hint">You can find this code again under Settings, where you can also change the questions the form asks.</p>
        <div className="pulse-row">
          <button
            type="button"
            className="ds-button ds-button--accent"
            onClick={() => {
              navigate("/");
              reloadMe();
            }}
          >
            Go to your leads
          </button>
          <button
            type="button"
            className="ds-button ds-button--soft"
            onClick={() => {
              navigate("/settings");
              reloadMe();
            }}
          >
            Edit the enquiry form
          </button>
        </div>
      </div>
    );
  }

  if (me.role !== "admin")
    return (
      <div className="ds-empty pulse-stack">
        <h1 className="ds-empty__title">No website connected yet</h1>
        <p>Ask an admin of {me.tenant.name} to add your website. Leads will show up here once it is connected.</p>
      </div>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // People type "example.com.au": accept it and add https:// for them.
    const typed = website.trim();
    const url = typed && !/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? `https://${typed}` : typed;
    const body = { website: url, ...(needsEmail ? { notifyEmail: email.trim() } : {}) };
    const parsed = SiteCreate.safeParse(body);
    const found: Errors = {};
    if (!parsed.success) for (const i of parsed.error.issues) found[(i.path[0] as keyof Errors) ?? "_"] ??= i.message;
    if (needsEmail && !email.trim()) found.notifyEmail = "Enter the email that should get new enquiries.";
    if (!typed) found.website = "Enter your website address, e.g. example.com.au";
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(found.website ? `${id}-website` : `${id}-email`)?.focus();
      return;
    }
    setBusy(true);
    try {
      setSite(await api.createSite(body));
    } catch (err) {
      if (err instanceof PulseApiError && err.status === 422 && err.fields) setErrors(err.fields as Errors);
      else if (err instanceof PulseApiError && err.code === "site_limit") setErrors({ _: "Your plan's websites are all in use. Reload the page to see them." });
      else if (err instanceof PulseApiError && err.status === 403) setErrors({ _: "Only an admin of this business can add a website." });
      else setErrors({ _: "We couldn't add your website. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  };

  const field = (k: "website" | "notifyEmail", fid: string, hint: string) => ({
    id: fid,
    className: "ds-input",
    disabled: busy,
    required: true,
    "aria-invalid": errors[k] ? (true as const) : undefined,
    "aria-describedby": [hint ? `${fid}-hint` : "", errors[k] ? `${fid}-err` : ""].filter(Boolean).join(" ") || undefined,
  });

  return (
    <div className="pulse-site-setup pulse-stack">
      <header className="pulse-stack">
        <h1 className="ds-heading">Add your website</h1>
        <p>Tell Pulse where your enquiry form will live. You get a short piece of code to paste into your site, and every enquiry then lands here as a lead.</p>
      </header>
      <form className="ds-card pulse-stack" onSubmit={(e) => void submit(e)} noValidate>
        {errors._ ? (
          <p className="ds-alert ds-alert--danger" role="alert">
            {errors._}
          </p>
        ) : null}
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-website`}>
            Website address
          </label>
          <span className="ds-hint" id={`${id}-website-hint`}>
            For example example.com.au. It must be a secure (https) website.
          </span>
          <input {...field("website", `${id}-website`, "y")} type="url" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} value={website} onChange={(e) => setWebsite(e.target.value)} />
          {errors.website ? (
            <p className="ds-error" id={`${id}-website-err`}>
              {errors.website}
            </p>
          ) : null}
        </div>
        {needsEmail ? (
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-email`}>
              Email for new enquiries
            </label>
            <span className="ds-hint" id={`${id}-email-hint`}>
              We email this address each time someone sends an enquiry.
            </span>
            <input {...field("notifyEmail", `${id}-email`, "y")} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            {errors.notifyEmail ? (
              <p className="ds-error" id={`${id}-email-err`}>
                {errors.notifyEmail}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="pulse-row">
          <button type="submit" className="ds-button ds-button--accent" disabled={busy}>
            {busy ? "Adding…" : "Add website"}
          </button>
        </div>
      </form>
    </div>
  );
}
