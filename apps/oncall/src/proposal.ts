import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { BOT } from "./config.ts";
import type { Comment } from "./github.ts";
import type { Proposal } from "./types.ts";

/**
 * A proposal lives in the agent's own comment on the incident issue, as a hidden marker. The repository is
 * public, so anyone can comment: a marker counts only when the workflow's bot wrote the comment, and an
 * approval counts only from an approver. The marker format is also read by the API's approve page
 * (apps/api/src/modules/oncall); change both together.
 */
const MARKER = /<!-- oncall:proposal ([A-Za-z0-9_-]+) -->/;

const toB64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");

export const encodeMarker = (p: Proposal) => `<!-- oncall:proposal ${toB64url(JSON.stringify(p))} -->`;

export function decodeMarker(body: string | null | undefined): Proposal | null {
  const m = MARKER.exec(body ?? "");
  if (!m) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1]!, "base64url").toString("utf8")) as Proposal;
    return p && p.v === 1 && Array.isArray(p.options) && typeof p.expiresAt === "string" ? p : null;
  } catch {
    return null;
  }
}

/** Swaps the marker in a comment body for the proposal's new state, keeping the visible text. */
export const replaceMarker = (body: string, p: Proposal) => body.replace(MARKER, encodeMarker(p));

export const isBot = (c: Comment) => c.user?.login === BOT && c.user.type === "Bot";

/** The agent's proposals on an issue, oldest first. Comments by anyone else are ignored, whatever they contain. */
export function proposalsIn(comments: Comment[]): Array<{ comment: Comment; proposal: Proposal }> {
  return comments.flatMap((comment) => {
    const proposal = isBot(comment) ? decodeMarker(comment.body) : null;
    return proposal ? [{ comment, proposal }] : [];
  });
}

export const isLive = (p: Proposal, now: Date) => p.status === "pending" && Date.parse(p.expiresAt) > now.getTime();

export function newKey(): { key: string; keyHash: string } {
  const key = randomBytes(32).toString("base64url");
  return { key, keyHash: hashKey(key) };
}
export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
export function keyMatches(key: string, keyHash: string): boolean {
  const a = Buffer.from(hashKey(key));
  const b = Buffer.from(keyHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type Command = { verb: "approve"; option: number | null } | { verb: "dismiss" };

/**
 * Reads an approver's reply. Only the first non-empty line counts, so a reply sent from an email client (which
 * may add a signature or quoted text underneath) still works: "approve", "/approve", "Approve 2", "dismiss".
 */
export function parseCommand(body: string | null | undefined): Command | null {
  const first = (body ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  const m = /^\/?(approve|approved|dismiss)(?:\s+#?(\d{1,2}))?[.!]?$/i.exec(first);
  if (!m) return null;
  if (m[1]!.toLowerCase() === "dismiss") return m[2] ? null : { verb: "dismiss" };
  return { verb: "approve", option: m[2] ? Number(m[2]) : null };
}
