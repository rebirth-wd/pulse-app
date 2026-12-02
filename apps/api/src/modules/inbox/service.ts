import { OVERDUE_AFTER_MS, type EnquiryNoteRow, type EnquiryRow, type EnquiryStatusValue } from "@rebirth-wd/db";
import type { DashboardEnquiry, DashboardEnquiryDetail, EnquiryNote, InboxView } from "@rebirth-wd/shared";

export const VIEW_STATUSES: Record<InboxView, EnquiryStatusValue[] | undefined> = {
  todo: ["new", "contacted", "quoted"],
  new: ["new"],
  contacted: ["contacted"],
  quoted: ["quoted"],
  won: ["won"],
  lost: ["lost"],
  // Every lead. Sales pitches are not leads (D63): they have a view of their own.
  all: ["new", "contacted", "quoted", "won", "lost"],
  sales: ["sales"],
};

export function toDashboardEnquiry(r: EnquiryRow, now = Date.now()): DashboardEnquiry {
  return {
    id: r.id,
    siteId: r.siteId,
    status: r.status,
    project: r.project,
    projectLabel: r.projectLabel,
    budget: r.budget,
    timing: r.timing,
    suburb: r.suburb,
    name: r.name,
    email: r.email,
    phone: r.phone,
    message: r.message,
    estimate: r.estimateMin != null && r.estimateMax != null ? { min: r.estimateMin, max: r.estimateMax } : null,
    details: r.details ?? [],
    value: r.value,
    overdue: r.status === "new" && now - r.createdAt.getTime() > OVERDUE_AFTER_MS,
    createdAt: r.createdAt.toISOString(),
    contactedAt: r.contactedAt?.toISOString() ?? null,
  };
}

export const toNote = (n: EnquiryNoteRow): EnquiryNote => ({ id: n.id, authorId: n.authorId, body: n.body, createdAt: n.createdAt.toISOString() });

export function toDetail(r: EnquiryRow, notes: EnquiryNoteRow[]): DashboardEnquiryDetail {
  return {
    ...toDashboardEnquiry(r),
    consentText: r.consentText,
    consentedAt: r.consentedAt.toISOString(),
    journey: (r.journey as DashboardEnquiryDetail["journey"]) ?? null,
    notes: notes.map(toNote),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Opaque keyset cursor: base64url("<iso created_at>|<id>"). */
export const encodeCursor = (r: EnquiryRow) => btoa(`${r.createdAt.toISOString()}|${r.id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function decodeCursor(c: string): { createdAt: Date; id: string } | null {
  try {
    const [iso, id] = atob(c.replace(/-/g, "+").replace(/_/g, "/")).split("|");
    const createdAt = new Date(iso ?? "");
    if (!id || !UUID.test(id) || Number.isNaN(createdAt.getTime())) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

export const isUuid = (v: string) => UUID.test(v);
