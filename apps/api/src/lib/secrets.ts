/**
 * Encryption at rest for per-client secrets (a client's own Resend API key). AES-256-GCM with the Worker
 * secret SETTINGS_ENCRYPTION_KEY (32 random bytes, base64). The tenant id is bound in as additional data, so
 * a ciphertext copied onto another tenant's row does not decrypt. Postgres only ever sees `v1.<iv>.<ciphertext>`.
 * Plaintext is never logged and never leaves the Worker except to the provider it belongs to.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export class SecretsError extends Error {}

async function importKey(keyB64: string | undefined): Promise<CryptoKey> {
  if (!keyB64) throw new SecretsError("SETTINGS_ENCRYPTION_KEY is not set");
  let raw: Uint8Array;
  try {
    raw = unb64(keyB64.trim());
  } catch {
    throw new SecretsError("SETTINGS_ENCRYPTION_KEY is not valid base64");
  }
  if (raw.length !== 32) throw new SecretsError("SETTINGS_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** True when the Worker can store secrets (the key is present and well-formed). */
export async function canStoreSecrets(keyB64: string | undefined): Promise<boolean> {
  try {
    await importKey(keyB64);
    return true;
  } catch {
    return false;
  }
}

export async function encryptSecret(keyB64: string | undefined, tenantId: string, plaintext: string): Promise<string> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(tenantId) }, key, enc.encode(plaintext));
  return `v1.${b64url(iv)}.${b64url(ct)}`;
}

/** Throws SecretsError when the key is missing or wrong, the data was tampered with, or it belongs to another tenant. */
export async function decryptSecret(keyB64: string | undefined, tenantId: string, stored: string): Promise<string> {
  const [v, iv, ct] = stored.split(".");
  if (v !== "v1" || !iv || !ct) throw new SecretsError("unknown secret format");
  const key = await importKey(keyB64);
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: enc.encode(tenantId) }, key, unb64(ct));
    return dec.decode(pt);
  } catch {
    throw new SecretsError("secret could not be decrypted");
  }
}
