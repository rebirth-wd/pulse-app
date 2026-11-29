import { inTenant } from "@rebirth-wd/db";
import { EnquiryListQuery, EnquiryUpdate, NoteCreate, fieldErrors, type DashboardSummary, type EnquiryList } from "@rebirth-wd/shared";
import type { PulseModule } from "../../types";
import { decodeCursor, encodeCursor, isUuid, toDashboardEnquiry, toDetail, toNote, VIEW_STATUSES } from "./service";

const readJson = async (req: Request): Promise<unknown> => {
  const raw = await req.text();
  if (raw.length > 16 * 1024) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

/** Lead inbox for the dashboard: list, detail, status/value updates, notes, Today tiles. */
export const inbox: PulseModule = {
  name: "inbox",
  requires: "enquiries",
  routes(app) {
    app.get("/dashboard/summary", async (c) => {
      const { tenantId } = c.var.auth;
      const s = await inTenant(await c.var.db(), tenantId, (r) => r.enquiries.summary());
      return c.json<DashboardSummary>(s);
    });

    app.get("/dashboard/enquiries", async (c) => {
      const parsed = EnquiryListQuery.safeParse(c.req.query());
      if (!parsed.success) return c.json({ error: "validation", fields: fieldErrors(parsed.error) }, 422);
      const { view, q, cursor, limit } = parsed.data;
      const before = cursor ? decodeCursor(cursor) : undefined;
      if (before === null) return c.json({ error: "validation", fields: { cursor: "Invalid cursor." } }, 422);
      const rows = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) =>
        r.enquiries.list({ statuses: VIEW_STATUSES[view], q, before, limit: limit + 1 }),
      );
      const page = rows.slice(0, limit);
      const now = Date.now();
      return c.json<EnquiryList>({
        items: page.map((r) => toDashboardEnquiry(r, now)),
        nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!) : null,
      });
    });

    app.get("/dashboard/enquiries/:id", async (c) => {
      const id = c.req.param("id");
      if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
      const found = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const row = await r.enquiries.get(id);
        return row ? toDetail(row, await r.notes.list(id)) : undefined;
      });
      return found ? c.json(found) : c.json({ error: "not_found" }, 404);
    });

    app.patch("/dashboard/enquiries/:id", async (c) => {
      const id = c.req.param("id");
      if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
      const parsed = EnquiryUpdate.safeParse(await readJson(c.req.raw));
      if (!parsed.success) return c.json({ error: "validation", fields: fieldErrors(parsed.error) }, 422);
      const row = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.enquiries.update(id, parsed.data));
      return row ? c.json(toDashboardEnquiry(row)) : c.json({ error: "not_found" }, 404);
    });

    app.post("/dashboard/enquiries/:id/notes", async (c) => {
      const id = c.req.param("id");
      if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
      const parsed = NoteCreate.safeParse(await readJson(c.req.raw));
      if (!parsed.success) return c.json({ error: "validation", fields: fieldErrors(parsed.error) }, 422);
      const { tenantId, userId } = c.var.auth;
      const note = await inTenant(await c.var.db(), tenantId, (r) => r.notes.add(id, userId, parsed.data.body));
      return note ? c.json(toNote(note), 201) : c.json({ error: "not_found" }, 404);
    });
  },
};
