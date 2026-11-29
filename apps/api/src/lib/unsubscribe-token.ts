/**
 * Signed, no-login unsubscribe tokens (Spam Act). `base64url(tenantId|email).base64url(hmac)`.
 * They never expire, so links in old emails keep working.
 */
const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function key(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signUnsubscribe(secret: string, tenantId: string, email: string): Promise<string> {
  const payload = enc.encode(`${tenantId}|${email.toLowerCase()}`);
  const sig = await crypto.subtle.sign("HMAC", await key(secret), payload);
  return `${b64url(payload)}.${b64url(sig)}`;
}

export async function verifyUnsubscribe(secret: string, token: string): Promise<{ tenantId: string; email: string } | null> {
  const [p, s] = token.split(".");
  if (!p || !s) return null;
  try {
    const payload = unb64url(p);
    const ok = await crypto.subtle.verify("HMAC", await key(secret), unb64url(s), payload);
    if (!ok) return null;
    const [tenantId, email] = new TextDecoder().decode(payload).split("|");
    return tenantId && email ? { tenantId, email } : null;
  } catch {
    return null;
  }
}
