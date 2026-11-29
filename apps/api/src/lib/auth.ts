/**
 * Dashboard auth (D7, D25). Verifies a Clerk session token from `Authorization: Bearer`, then maps the token's
 * active Organization to a Pulse tenant. The tenant id never comes from the request itself.
 *
 * Key: CLERK_JWT_KEY (PEM, networkless) when set, else the instance JWKS at
 * https://<frontend-api>/.well-known/jwks.json, derived from the public CLERK_PUBLISHABLE_KEY and cached per isolate.
 */
import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTPayload, type CryptoKey } from "jose";
import { orgAccess } from "@rebirth-wd/db";
import type { OrgRole } from "@rebirth-wd/shared";
import type { MiddlewareHandler } from "hono";
import type { AppEnv, Bindings } from "../types";

export interface DashboardAuth {
  userId: string;
  orgId: string;
  role: OrgRole;
  tenantId: string;
}

export class AuthError extends Error {
  constructor(
    public status: 401 | 403,
    public code: string,
    public orgId?: string,
  ) {
    super(code);
  }
}

/** pk_test_<base64("<frontend-api-host>$")> -> https://<frontend-api-host> */
export function issuerFromPublishableKey(pk: string): string {
  const m = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/.exec(pk);
  if (!m) throw new Error("CLERK_PUBLISHABLE_KEY is malformed");
  const host = atob(m[2]!.replace(/-/g, "+").replace(/_/g, "/")).replace(/\$$/, "");
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error("CLERK_PUBLISHABLE_KEY is malformed");
  return `https://${host}`;
}

export const dashboardOrigins = (env: Bindings): string[] =>
  (env.DASHBOARD_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Accepts a PEM (literal "\\n" allowed, as Clerk's dashboard shows it) or bare base64 SPKI (no spaces: easy to pass as a var). */
export function toPem(key: string): string {
  const k = key.trim().replace(/\\n/g, "\n");
  if (k.startsWith("-----BEGIN")) return k;
  const body = k.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? "";
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
}

type KeyInput = CryptoKey | ReturnType<typeof createRemoteJWKSet>;
const keyCache = new Map<string, Promise<KeyInput>>();

function verificationKey(env: Bindings, issuer: string): Promise<KeyInput> {
  const id = env.CLERK_JWT_KEY ? `pem:${env.CLERK_JWT_KEY}` : `jwks:${issuer}`;
  let k = keyCache.get(id);
  if (!k) {
    k = env.CLERK_JWT_KEY
      ? importSPKI(toPem(env.CLERK_JWT_KEY), "RS256")
      : Promise.resolve(createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), { cooldownDuration: 30_000, cacheMaxAge: 3_600_000 }));
    k.catch(() => keyCache.delete(id));
    keyCache.set(id, k);
  }
  return k;
}

interface ClerkClaims extends JWTPayload {
  azp?: string;
  sts?: string;
  /** Session token v2: active Organization. */
  o?: { id?: string; rol?: string };
  /** Session token v1. */
  org_id?: string;
  org_role?: string;
}

/** Verifies signature, issuer, expiry and authorized party. Returns the user and active org. */
export async function verifySessionToken(token: string, env: Bindings): Promise<{ userId: string; orgId: string | null; role: OrgRole | null }> {
  if (!env.CLERK_PUBLISHABLE_KEY) throw new AuthError(401, "auth_not_configured");
  const issuer = issuerFromPublishableKey(env.CLERK_PUBLISHABLE_KEY);
  const key = await verificationKey(env, issuer);
  let payload: ClerkClaims;
  try {
    // A union of key types: jose overloads take either a key or a JWKS getter.
    ({ payload } = await jwtVerify<ClerkClaims>(token, key as CryptoKey, { issuer, algorithms: ["RS256"], clockTolerance: 5 }));
  } catch {
    throw new AuthError(401, "invalid_token");
  }
  if (!payload.sub) throw new AuthError(401, "invalid_token");
  // azp: the origin the token was minted for. Required, and must be a known dashboard origin.
  if (!payload.azp || !dashboardOrigins(env).includes(payload.azp)) throw new AuthError(401, "invalid_token");
  if (payload.sts === "pending") throw new AuthError(403, "org_required");
  const orgId = payload.o?.id ?? payload.org_id ?? null;
  const rawRole = (payload.o?.rol ?? payload.org_role ?? "").replace(/^org:/, "");
  const role: OrgRole | null = orgId ? (rawRole === "admin" ? "admin" : "member") : null;
  return { userId: payload.sub, orgId, role };
}

const ALLOW_HEADERS = "authorization, content-type";
const ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE";

/** Comma-separated Clerk user ids allowed into /v1/operator/* (D28). Empty = no operators. */
export const operatorUserIds = (env: Bindings): string[] =>
  (env.OPERATOR_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * What a route group needs from the session:
 * - "tenant": an active org linked to a tenant that is not suspended (/v1/dashboard/*, sets `c.var.auth`).
 * - "org": any active org, linked or not (/v1/onboarding/*, sets `c.var.session`): the "Link this business" button.
 * - "operator": a user on OPERATOR_USER_IDS, any or no org (/v1/operator/*, sets `c.var.operator`).
 */
export type SessionMode = "tenant" | "org" | "operator";

/**
 * Mounted once per route group by createApp: CORS for the dashboard origins, preflight, token check, then the
 * mode's own rule. Modules only read `c.var.auth`, `c.var.session` or `c.var.operator`.
 */
export function sessionAuth(mode: SessionMode): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const origin = c.req.header("origin");
    const allowed = origin && dashboardOrigins(c.env).includes(origin) ? origin : undefined;
    const cors: Record<string, string> = allowed ? { "access-control-allow-origin": allowed, vary: "Origin" } : { vary: "Origin" };
    if (c.req.method === "OPTIONS") {
      if (!allowed) return c.body(null, 204, cors);
      return c.body(null, 204, { ...cors, "access-control-allow-methods": ALLOW_METHODS, "access-control-allow-headers": ALLOW_HEADERS, "access-control-max-age": "86400" });
    }
    const fail = (e: AuthError) =>
      c.json(e.orgId ? { error: e.code, orgId: e.orgId } : { error: e.code }, e.status, {
        ...cors,
        "cache-control": "private, no-store",
        ...(e.status === 401 ? { "www-authenticate": 'Bearer error="invalid_token"' } : {}),
      });
    const header = c.req.header("authorization") ?? "";
    const token = /^Bearer (\S+)$/.exec(header)?.[1];
    if (!token) return fail(new AuthError(401, "unauthenticated"));
    try {
      const session = await verifySessionToken(token, c.env);
      if (mode === "operator") {
        // The org is ignored: an operator works across tenants. Only the verified user id counts.
        if (!operatorUserIds(c.env).includes(session.userId)) throw new AuthError(403, "not_operator");
        c.set("operator", { userId: session.userId });
      } else {
        if (!session.orgId || !session.role) throw new AuthError(403, "org_required");
        if (mode === "org") {
          c.set("session", { userId: session.userId, orgId: session.orgId, role: session.role });
        } else {
          const access = await orgAccess(await c.var.db(), session.orgId);
          if (access.state === "unlinked") throw new AuthError(403, "org_not_linked", session.orgId);
          if (access.suspended) throw new AuthError(403, "tenant_suspended");
          c.set("auth", { userId: session.userId, orgId: session.orgId, role: session.role, tenantId: access.tenantId });
        }
      }
    } catch (e) {
      if (e instanceof AuthError) return fail(e);
      throw e;
    }
    await next();
    for (const [k, v] of Object.entries(cors)) c.header(k, v);
    c.header("cache-control", "private, no-store");
  };
}

/** /v1/dashboard/*: a linked, active tenant (D25). */
export const dashboardAuth = sessionAuth("tenant");

/** For admin-only routes, after dashboardAuth. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.var.auth.role !== "admin") return c.json({ error: "forbidden" }, 403);
  await next();
};
