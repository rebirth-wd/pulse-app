import { CopyCode } from "../../lib/CopyCode";

/** Where a client makes their login: the dashboard's own sign-up page. */
export const signUpAddress = (origin: string) => `${origin.replace(/\/+$/, "")}/sign-up`;

/**
 * The invitation the operator sends a client (D72). Pulse holds no Clerk secret (D25), so it cannot create the
 * login itself: the client makes it at the dashboard's sign-up page and presses "Link this business", and the
 * operator approves that under "Waiting to be linked".
 */
export function inviteText(business: string, origin: string): string {
  return [
    "Hi,",
    "",
    `Your website dashboard for ${business} is ready. It shows every enquiry from your website in one place.`,
    "",
    "To set up your login:",
    `1. Open ${signUpAddress(origin)} and create your login with this email address.`,
    `2. When it asks for your business, type: ${business}`,
    '3. Press "Link this business".',
    "",
    "I'll connect it at my end, and your enquiries will be there the next time you open the dashboard.",
    "",
    "Rebirth Web Design",
  ].join("\n");
}

export const inviteMailto = (to: string, business: string, origin: string): string =>
  `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(`Your website dashboard for ${business}`)}&body=${encodeURIComponent(inviteText(business, origin))}`;

/** Shown for a business with no login linked yet: an invitation to email, or to copy into a message. */
export function InviteLogin({ business, email, onClose }: { business: string; email: string; onClose?: () => void }) {
  const origin = location.origin;
  return (
    <div className="pulse-stack" data-invite-login>
      <p>
        Send {business} this invitation. They create their own login, press "Link this business", and it then shows up under "Waiting to be linked" for you
        to approve.
      </p>
      <pre className="pulse-invite">{inviteText(business, origin)}</pre>
      <div className="pulse-row">
        {email.trim() ? (
          <a className="ds-button ds-button--accent" href={inviteMailto(email, business, origin)}>
            Email the invitation
          </a>
        ) : null}
        {onClose ? (
          <button type="button" className="ds-action" onClick={onClose}>
            Close
          </button>
        ) : null}
      </div>
      <CopyCode code={signUpAddress(origin)} label="Copy sign-up link" />
    </div>
  );
}
