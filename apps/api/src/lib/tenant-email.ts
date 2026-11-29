import type { TenantRepos, TenantRow } from "@rebirth-wd/db";
import type { Bindings } from "../types";
import type { Sender } from "./email";
import { decryptSecret, SecretsError } from "./secrets";
import { signUnsubscribe } from "./unsubscribe-token";

/**
 * The business's own Resend sender, if the operator saved one (key + from address). Undefined means: use the
 * Pulse platform sender and its sandbox rules, exactly as before. A key that cannot be decrypted (wrong or
 * rotated SETTINGS_ENCRYPTION_KEY) is treated as "not set" and logged without any key material.
 */
export async function tenantSender(env: Bindings, r: TenantRepos, tenant: Pick<TenantRow, "id" | "name">): Promise<Sender | undefined> {
  const s = await r.settings.get();
  if (!s?.resendKeyEnc || !s.fromEmail) return undefined;
  try {
    const apiKey = await decryptSecret(env.SETTINGS_ENCRYPTION_KEY, tenant.id, s.resendKeyEnc);
    return { apiKey, from: `${tenant.name.replace(/[<>"\r\n]/g, "")} <${s.fromEmail}>` };
  } catch (e) {
    if (!(e instanceof SecretsError)) throw e;
    console.error("tenant Resend key unusable; falling back to the platform sender", tenant.id, e.message);
    return undefined;
  }
}

/** Spam Act: the signed one-click unsubscribe link for a lead-facing email, plus its mail headers. */
export async function unsubscribeLink(env: Bindings, tenantId: string, email: string): Promise<{ url: string; headers: Record<string, string> }> {
  if (!env.UNSUBSCRIBE_SECRET || !env.PUBLIC_API_URL) throw new Error("UNSUBSCRIBE_SECRET and PUBLIC_API_URL are required for lead email");
  const token = await signUnsubscribe(env.UNSUBSCRIBE_SECRET, tenantId, email);
  const url = `${env.PUBLIC_API_URL.replace(/\/$/, "")}/v1/unsubscribe?t=${encodeURIComponent(token)}`;
  return { url, headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}
