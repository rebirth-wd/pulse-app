/**
 * Test-only stand-in for Clerk's token issuer: an RSA key pair, a fake publishable key for a fake instance,
 * and session tokens with Clerk's v2 claims. The API is pointed at the public key through CLERK_JWT_KEY,
 * so no test ever reaches Clerk or creates a real org (Clerk free-tier quota).
 */
import { exportSPKI, generateKeyPair, SignJWT, type CryptoKey } from "jose";

export const TEST_CLERK_HOST = "pulse-test.clerk.accounts.dev";
export const TEST_CLERK_PK = `pk_test_${btoa(`${TEST_CLERK_HOST}$`)}`;
export const TEST_CLERK_ISSUER = `https://${TEST_CLERK_HOST}`;
export const DASHBOARD_ORIGIN = "http://localhost:5173";

export interface TokenOpts {
  sub?: string;
  org?: string | null;
  role?: "admin" | "member";
  azp?: string | null;
  iss?: string;
  expiresIn?: number;
  sts?: string;
  /** Use v1 claims (org_id / org_role) instead of v2's `o`. */
  v1?: boolean;
  key?: CryptoKey;
}

export async function testIssuer() {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  const pem = await exportSPKI(publicKey);
  async function token(o: TokenOpts = {}): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = { sid: "sess_test", v: o.v1 ? 1 : 2 };
    if (o.azp !== null) claims.azp = o.azp ?? DASHBOARD_ORIGIN;
    if (o.sts) claims.sts = o.sts;
    if (o.org !== null) {
      const org = o.org ?? "org_test_a";
      const role = o.role ?? "admin";
      if (o.v1) Object.assign(claims, { org_id: org, org_role: `org:${role}` });
      else claims.o = { id: org, rol: role, slg: org, per: "", fpm: "" };
    }
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "ins_test" })
      .setSubject(o.sub ?? "user_test_1")
      .setIssuer(o.iss ?? TEST_CLERK_ISSUER)
      .setIssuedAt(now - 5)
      .setNotBefore(now - 5)
      .setExpirationTime(now + (o.expiresIn ?? 60))
      .sign(o.key ?? privateKey);
  }
  return { pem, token, privateKey };
}
