/**
 * End-to-end through the Hono app, the queue consumer and the cron job, against real Postgres as pulse_app.
 * Resend and Turnstile are mocked (no real email, no quota).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EnquiryCreated, WidgetConfig } from "@rebirth-wd/shared";
import { createApp, createQueue, createScheduled } from "./app";
import type { Job } from "./lib/jobs";
import { signUnsubscribe } from "./lib/unsubscribe-token";
import { modules } from "./registry";
import { demoSite, fakeFetch, harness, ORIGIN, provisionSite, serverUrl, type Harness } from "./test/harness";

const body = (over: Record<string, unknown> = {}) => ({
  siteKey: "pk_demo_site_001",
  project: "kitchen",
  budget: "$30k to $50k",
  timing: "Just planning",
  suburb: "Paddington",
  name: "Sam Lead",
  email: "sam@lead.example",
  phone: "0400 000 000",
  consent: true,
  page: "/get-a-price/",
  journey: { landing: "/", referrer: "https://www.google.com/", device: "mobile", pages: [{ path: "/", at: 1 }] },
  ...over,
});

describe.skipIf(!serverUrl)("Pulse API v1 (real Postgres, mocked Resend/Turnstile)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let site: { tenantId: string; siteId: string };

  const post = (b: unknown, origin: string | null = ORIGIN, type = "text/plain;charset=UTF-8") =>
    app.request(
      "/v1/enquiries",
      { method: "POST", body: typeof b === "string" ? b : JSON.stringify(b), headers: { "content-type": type, ...(origin ? { origin } : {}) } },
      h.env,
    );

  async function runQueue(jobs: Job[]) {
    const acked: string[] = [];
    const retried: string[] = [];
    const messages = jobs.map((body, i) => ({
      id: String(i),
      body,
      attempts: 1,
      timestamp: new Date(),
      ack: () => acked.push(body.type),
      retry: () => retried.push(body.type),
    }));
    await createQueue(modules, h.deps)({ messages, queue: "pulse-email" } as unknown as MessageBatch<Job>, h.env, {} as ExecutionContext);
    return { acked, retried };
  }

  beforeAll(async () => {
    h = await harness("pulse_test_api");
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    site = await provisionSite(h.owner, demoSite());
  });
  afterEach(() => vi.unstubAllGlobals());

  describe("GET /v1/widget/config", () => {
    it("returns the site's form config with a CORS header for an allowed origin", async () => {
      const res = await app.request("/v1/widget/config?key=pk_demo_site_001", { headers: { origin: ORIGIN } }, h.env);
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      const cfg = WidgetConfig.parse(await res.json());
      expect(cfg.form.projects[0]).toMatchObject({ value: "kitchen", priceMin: 35000 });
      expect(cfg.turnstileSiteKey).toBeNull();
    });
    it("rejects bad keys, unknown sites and other origins", async () => {
      expect((await app.request("/v1/widget/config?key=nope", {}, h.env)).status).toBe(400);
      expect((await app.request("/v1/widget/config?key=pk_unknown_0001", { headers: { origin: ORIGIN } }, h.env)).status).toBe(404);
      const other = await app.request("/v1/widget/config?key=pk_demo_site_001", { headers: { origin: "https://evil.example" } }, h.env);
      expect(other.status).toBe(403);
      expect(other.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  describe("POST /v1/enquiries", () => {
    it("stores the lead, computes the ballpark server-side and enqueues two email jobs", async () => {
      const res = await post(body());
      expect(res.status).toBe(201);
      expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      const out = EnquiryCreated.parse(await res.json());
      expect(out.estimate).toEqual({ min: 35000, max: 90000 });
      const { rows } = await h.owner.query("SELECT * FROM enquiries");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: out.id,
        tenant_id: site.tenantId,
        project_label: "Kitchen",
        budget: "$30k to $50k",
        consent_text: "I agree to Calder + Vale using my details to reply.",
        estimate_min: 35000,
        status: "new",
      });
      expect(rows[0].journey).toMatchObject({ referrer: "https://www.google.com/", page: "/get-a-price/" });
      expect(h.queue.map((j) => j.type)).toEqual(["email.business_alert", "email.lead_confirmation"]);
    });

    it("drops budget/timing values that are not in the site's lists, and has no estimate when none is set", async () => {
      const res = await post(body({ project: "other", budget: "a million", timing: "yesterday" }));
      expect(res.status).toBe(201);
      expect(((await res.json()) as { estimate: unknown }).estimate).toBeNull();
      const { rows } = await h.owner.query("SELECT budget, timing FROM enquiries");
      expect(rows[0]).toEqual({ budget: null, timing: null });
    });

    it("also accepts application/json and answers its preflight", async () => {
      const pre = await app.request("/v1/enquiries", { method: "OPTIONS", headers: { origin: ORIGIN } }, h.env);
      expect(pre.status).toBe(204);
      expect(pre.headers.get("access-control-allow-headers")).toBe("content-type");
      expect((await post(body(), ORIGIN, "application/json")).status).toBe(201);
    });

    it("returns visitor-safe field errors", async () => {
      const res = await post(body({ consent: false, email: "x" }));
      expect(res.status).toBe(422);
      const err = (await res.json()) as { fields: Record<string, string> };
      expect(Object.keys(err.fields).sort()).toEqual(["consent", "email"]);
      expect((await post(body({ project: "pool" }))).status).toBe(422);
      expect((await post("{not json")).status).toBe(400);
      expect((await post("x".repeat(70_000))).status).toBe(413);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(0);
    });

    it("refuses origins the site does not list, and unknown site keys", async () => {
      expect((await post(body(), "https://evil.example")).status).toBe(403);
      expect((await post(body(), null)).status).toBe(403);
      expect((await post(body({ siteKey: "pk_unknown_0001" }))).status).toBe(404);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(0);
    });

    it("honeypot: looks successful, stores and sends nothing", async () => {
      const res = await post(body({ company_website: "http://spam.example" }));
      expect(res.status).toBe(201);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(0);
      expect(h.queue).toEqual([]);
    });

    it("sent faster than a person can fill it in: looks successful, stores and sends nothing (D63)", async () => {
      const res = await post(body({ elapsedMs: 900 }));
      expect(res.status).toBe(201);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(0);
      expect(h.queue).toEqual([]);
      // A person's pace, and a sender that gives no time at all (the site's no-JavaScript form), both go through.
      expect((await post(body({ elapsedMs: 45_000 }))).status).toBe(201);
      expect((await post(body())).status).toBe(201);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(2);
    });

    it("answers the business made compulsory must be given, and must be from its lists (D63)", async () => {
      const form = demoSite().site.formConfig as Record<string, unknown>;
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { formConfig: { ...form, required: ["budget", "timing", "phone"] } }));
      const res = await post(body({ budget: undefined, timing: "yesterday", phone: undefined }));
      expect(res.status).toBe(422);
      const err = (await res.json()) as { fields: Record<string, string> };
      expect(err.fields).toEqual({ budget: "Choose a budget.", timing: "Choose when you would like to start.", phone: "Enter a phone number." });
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(0);
      // Suburb was not made compulsory, so it can still be left out.
      expect((await post(body({ suburb: undefined }))).status).toBe(201);
      // A compulsory question with nothing to choose from cannot be asked, so it is not enforced.
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { formConfig: { ...form, budgets: [], required: ["budget"] } }));
      expect((await post(body({ budget: undefined }))).status).toBe(201);
    });

    it("a sales pitch is kept as `sales` and nobody is alerted or emailed (D63)", async () => {
      const pitch = body({ kind: "sales", project: "sales-pitch", budget: undefined, timing: undefined, suburb: undefined, message: "We build websites. Can we quote?" });
      const res = await post(pitch);
      expect(res.status).toBe(201);
      expect(EnquiryCreated.parse(await res.json()).estimate).toBeNull();
      const { rows } = await h.owner.query("SELECT * FROM enquiries");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "sales", project: "sales-pitch", project_label: "Sales pitch", budget: null, estimate_min: null, contacted_at: null, message: "We build websites. Can we quote?" });
      expect(rows[0].journey).toEqual({ page: "/get-a-price/", pages: [] });
      expect(h.queue).toEqual([]);
      // It needs a message, and it skips the questions asked of customers even when they are compulsory.
      const noMessage = await post({ ...pitch, message: "" });
      expect(noMessage.status).toBe(422);
      expect(((await noMessage.json()) as { fields: Record<string, string> }).fields).toEqual({ message: "Tell us what you are offering." });
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { formConfig: { ...(demoSite().site.formConfig as Record<string, unknown>), required: ["budget", "timing", "suburb", "phone"] } }));
      expect((await post({ ...pitch, phone: undefined })).status).toBe(201);
      // The follow-up cron and the Today tiles only look at `new` leads, so a pitch is never chased.
      await h.owner.query("UPDATE enquiries SET created_at = now() - interval '3 days'");
      await createScheduled(modules, h.deps)({ scheduledTime: Math.floor(Date.now() / 3600_000) * 3600_000 } as ScheduledController, h.env, {} as ExecutionContext);
      expect(h.queue).toEqual([]);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries WHERE overdue_at IS NOT NULL")).rows[0].n).toBe(0);
    });

    it("a supply-only order is a lead that records the item and its listed price, with its own emails (D66)", async () => {
      // Budget and timing are compulsory on this form, and neither is asked of someone ordering a listed item.
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { formConfig: { ...(demoSite().site.formConfig as Record<string, unknown>), required: ["budget", "timing"] } }));
      const order = body({ kind: "supply", project: "supply-only", item: "3 m flat-pack kitchen", itemPrice: 6900, budget: undefined, timing: undefined, page: "/supply-only/" });
      const res = await post(order);
      expect(res.status).toBe(201);
      expect(EnquiryCreated.parse(await res.json()).estimate).toEqual({ min: 6900, max: 6900 });
      const { rows } = await h.owner.query("SELECT * FROM enquiries");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "new", project: "supply-only", project_label: "Supply only: 3 m flat-pack kitchen", budget: null, timing: null, suburb: "Paddington", estimate_min: 6900, estimate_max: 6900 });
      expect(h.queue.map((j) => j.type)).toEqual(["email.business_alert", "email.lead_confirmation"]);

      const f = fakeFetch();
      vi.stubGlobal("fetch", f.impl);
      await runQueue([...h.queue]);
      const [alert, thanks] = f.calls.map((c) => c.body as { subject: string; html: string; text: string });
      expect(alert!.subject).toBe("New supply-only order request: 3 m flat-pack kitchen, Paddington (Sam Lead)");
      expect(alert!.text).toContain("Order (supply only): 3 m flat-pack kitchen");
      expect(alert!.text).toContain("Listed price: $6,900");
      expect(alert!.text).not.toContain("Ballpark");
      expect(thanks!.subject).toBe("Thanks, Sam. Calder + Vale has your order request");
      expect(thanks!.text).toContain("3 m flat-pack kitchen at the listed price of $6,900, supply only");
      expect(thanks!.text).toContain("nothing has been charged");
      expect(thanks!.html).toContain("Unsubscribe");

      // An order has to say what is being ordered. A quote for a project called "supply-only" does not exist.
      const empty = await post({ ...order, item: "" });
      expect(empty.status).toBe(422);
      expect(((await empty.json()) as { fields: Record<string, string> }).fields).toEqual({ item: "Choose what you would like to order." });
      expect((await post({ ...order, kind: undefined })).status).toBe(422);
    });

    it("the business's own questions: answers on the list are kept with the lead and emailed; a compulsory one cannot be left out (D69)", async () => {
      const base = demoSite().site.formConfig as { projects: Array<{ value: string }> };
      const [first, second] = base.projects.map((p) => p.value);
      const questions = [
        { id: "layout", label: "Is the layout changing?", type: "buttons", options: ["Same layout", "New layout"], required: true },
        { id: "home", label: "What kind of home is it?", type: "dropdown", options: ["House", "Unit"] },
        // Asked only about another project: an answer sent with this one is not kept.
        { id: "size", label: "How big is it?", type: "buttons", options: ["Small", "Large"], required: true, projects: [second] },
      ];
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { formConfig: { ...base, questions } }));

      const missing = await post(body({ project: first }));
      expect(missing.status).toBe(422);
      expect(((await missing.json()) as { fields: Record<string, string> }).fields).toEqual({ "q:layout": "Choose an answer: Is the layout changing?" });
      // An answer that is not on the business's list counts as no answer.
      expect((await post(body({ project: first, answers: { layout: "Whatever you like" } }))).status).toBe(422);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM enquiries")).rows[0].n).toBe(0);

      const res = await post(body({ project: first, answers: { layout: "New layout", home: "<b>Castle</b>", size: "Large", unknown: "x" } }));
      expect(res.status).toBe(201);
      const { rows } = await h.owner.query("SELECT details FROM enquiries");
      expect(rows[0].details).toEqual([{ question: "Is the layout changing?", answer: "New layout" }]);

      const f = fakeFetch();
      vi.stubGlobal("fetch", f.impl);
      await runQueue([...h.queue]);
      const alert = f.calls[0]!.body as { text: string; html: string };
      expect(alert.text).toContain("Is the layout changing?: New layout");
      expect(alert.html).toContain("Is the layout changing?");

      // A supply-only order is not asked the questions, compulsory or not.
      expect((await post(body({ kind: "supply", project: "supply-only", item: "Base cabinet", itemPrice: 389, email: "other@lead.example" }))).status).toBe(201);
    });

    it("the website's back-up form is never refused for an answer it did not ask for: the lead is kept and says so (D71)", async () => {
      const base = demoSite().site.formConfig as { projects: Array<{ value: string }> };
      const questions = [
        { id: "layout", label: "Is the layout changing?", type: "buttons", options: ["Same layout", "New layout"], required: true },
        { id: "home", label: "What kind of home is it?", type: "dropdown", options: ["House", "Unit"], required: true },
        { id: "extra", label: "Anything else?", type: "buttons", options: ["Yes", "No"] },
      ];
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { formConfig: { ...base, required: ["timing", "phone"], questions } }));
      const project = base.projects[0]!.value;

      // The Pulse form is still held to every compulsory answer.
      expect((await post(body({ project, timing: undefined, phone: undefined }))).status).toBe(422);

      // The back-up form knew one of the questions and none of the newer settings.
      const res = await post(body({ project, timing: undefined, phone: undefined, answers: { home: "Unit" }, fallback: true }));
      expect(res.status).toBe(201);
      const { rows } = await h.owner.query("SELECT timing, phone, details FROM enquiries");
      expect(rows).toHaveLength(1);
      expect(rows[0].timing).toBeNull();
      expect(rows[0].phone).toBeNull();
      expect(rows[0].details).toEqual([
        { question: "Is the layout changing?", answer: "Not answered (sent from the website's back-up form)" },
        { question: "What kind of home is it?", answer: "Unit" },
      ]);

      // Everything else is checked as usual: a project the business does not offer is still refused.
      expect((await post(body({ project: "no-such-project", fallback: true, email: "other@lead.example" }))).status).toBe(422);
    });

    it("requires a valid Turnstile token when the site has Turnstile", async () => {
      await provisionSite(h.owner, demoSite("pk_demo_site_001", { turnstileSiteKey: "1x00000000000000000000AA" }));
      const f = fakeFetch({ turnstile: false });
      vi.stubGlobal("fetch", f.impl);
      expect((await post(body())).status).toBe(403);
      expect((await post(body({ turnstileToken: "bad" }))).status).toBe(403);
      vi.stubGlobal("fetch", fakeFetch({ turnstile: true }).impl);
      expect((await post(body({ turnstileToken: "XXXX.DUMMY.TOKEN.XXXX" }))).status).toBe(201);
      expect(f.calls[0]?.body).toMatchObject({ secret: h.env.TURNSTILE_SECRET_KEY, response: "bad" });
    });

    describe("flood protection (D46)", () => {
      const limiter = (blocked: (key: string) => boolean) => {
        const keys: string[] = [];
        const binding = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: !blocked(key) }) } as unknown as RateLimit;
        return { keys, binding };
      };
      const postFrom = (env: Harness["env"], ip: string, a: ReturnType<typeof createApp> = app) =>
        a.request("/v1/enquiries", { method: "POST", body: JSON.stringify(body()), headers: { "content-type": "text/plain", origin: ORIGIN, "cf-connecting-ip": ip } }, env);

      it("answers 429 before the database is opened when one visitor sends too many", async () => {
        const perVisitor = limiter(() => true);
        const connect = vi.fn(h.deps.connect);
        const res = await postFrom({ ...h.env, ENQUIRY_VISITOR_LIMITER: perVisitor.binding }, "203.0.113.9", createApp(modules, { connect }));
        expect(res.status).toBe(429);
        expect(await res.json()).toEqual({ error: "rate_limited" });
        expect(res.headers.get("retry-after")).toBe("60");
        // The widget must be able to read the answer, so it can offer the site's own form (D6).
        expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
        expect(perVisitor.keys).toEqual(["pk_demo_site_001:203.0.113.9"]);
        expect(connect).not.toHaveBeenCalled();
        expect(h.queue).toHaveLength(0);
      });

      it("answers 429 when one website gets too many in total, whoever sends them", async () => {
        const perSite = limiter(() => true);
        const res = await postFrom({ ...h.env, ENQUIRY_SITE_LIMITER: perSite.binding }, "203.0.113.10");
        expect(res.status).toBe(429);
        expect(perSite.keys).toEqual(["pk_demo_site_001"]);
        const { rows } = await h.owner.query("SELECT count(*)::int AS n FROM enquiries");
        expect(rows[0].n).toBe(0);
      });

      it("lets enquiries through under the limits, when a limiter fails, and when RATE_LIMIT is off", async () => {
        const ok = limiter(() => false);
        expect((await postFrom({ ...h.env, ENQUIRY_VISITOR_LIMITER: ok.binding, ENQUIRY_SITE_LIMITER: ok.binding }, "203.0.113.11")).status).toBe(201);
        expect(ok.keys).toEqual(["pk_demo_site_001:203.0.113.11", "pk_demo_site_001"]);
        const broken = { limit: async () => Promise.reject(new Error("limiter down")) } as unknown as RateLimit;
        const err = vi.spyOn(console, "error").mockImplementation(() => {});
        expect((await postFrom({ ...h.env, ENQUIRY_VISITOR_LIMITER: broken, ENQUIRY_SITE_LIMITER: broken }, "203.0.113.12")).status).toBe(201);
        err.mockRestore();
        const all = limiter(() => true);
        expect((await postFrom({ ...h.env, RATE_LIMIT: "off", ENQUIRY_VISITOR_LIMITER: all.binding, ENQUIRY_SITE_LIMITER: all.binding }, "203.0.113.13")).status).toBe(201);
        expect(all.keys).toEqual([]);
      });
    });

    it("a site key only ever writes into its own tenant", async () => {
      const other = await provisionSite(h.owner, demoSite("pk_other_site_01", { allowedOrigins: ["https://other.example"] }));
      expect((await post(body({ siteKey: "pk_other_site_01" }), "https://other.example")).status).toBe(201);
      expect((await post(body())).status).toBe(201);
      const { rows } = await h.owner.query("SELECT tenant_id FROM enquiries ORDER BY created_at");
      expect(rows.map((r) => r.tenant_id)).toEqual([other.tenantId, site.tenantId]);
    });
  });

  describe("email jobs (queue consumer)", () => {
    it("business alert goes to the business with reply-to the lead, once", async () => {
      await post(body());
      const f = fakeFetch();
      vi.stubGlobal("fetch", f.impl);
      const alert = h.queue.filter((j) => j.type === "email.business_alert");
      expect(await runQueue(alert)).toEqual({ acked: ["email.business_alert"], retried: [] });
      await runQueue(alert); // redelivery
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]!.body).toMatchObject({ to: ["owner@calder.example"], reply_to: "sam@lead.example" });
      expect((f.calls[0]!.body as { subject: string }).subject).toBe("New enquiry: Kitchen, Paddington (Sam Lead)");
    });

    it("lead confirmation carries one-click unsubscribe headers and honours suppression", async () => {
      await post(body());
      const lead = h.queue.filter((j) => j.type === "email.lead_confirmation");
      const f = fakeFetch();
      vi.stubGlobal("fetch", f.impl);
      await runQueue(lead);
      const sent = f.calls[0]!.body as { to: string[]; reply_to: string; headers: Record<string, string>; html: string };
      expect(sent.to).toEqual(["sam@lead.example"]);
      expect(sent.reply_to).toBe("hello@calder.example");
      expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      const url = sent.headers["List-Unsubscribe"]!.slice(1, -1);
      expect(url.startsWith("https://api.pulse.example/v1/unsubscribe?t=")).toBe(true);
      expect(sent.html).toContain("$35,000 to $90,000");

      // Following the link unsubscribes; a second enquiry from the same person gets no confirmation.
      const res = await app.request(url.replace("https://api.pulse.example", ""), {}, h.env);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("You are unsubscribed");
      h.queue.length = 0;
      await post(body());
      await runQueue(h.queue.filter((j) => j.type === "email.lead_confirmation"));
      expect(f.calls).toHaveLength(1);
    });

    it("sandbox mode sends business mail but never lead mail (Resend sandbox, D17)", async () => {
      await post(body());
      const f = fakeFetch();
      vi.stubGlobal("fetch", f.impl);
      await runQueue(h.queue.map((j) => j));
      expect(f.calls).toHaveLength(2);
      f.calls.length = 0;
      await h.reset();
      await provisionSite(h.owner, demoSite());
      await post(body());
      const env = { ...h.env, EMAIL_MODE: "sandbox" as const };
      await createQueue(modules, h.deps)(
        { messages: h.queue.map((b, i) => ({ id: String(i), body: b, attempts: 1, timestamp: new Date(), ack() {}, retry() {} })) } as unknown as MessageBatch<Job>,
        env,
        {} as ExecutionContext,
      );
      expect(f.calls.map((c) => (c.body as { to: string[] }).to[0])).toEqual(["owner@calder.example"]);
    });

    it("a Resend failure retries the job and does not mark it sent", async () => {
      await post(body());
      vi.stubGlobal("fetch", fakeFetch({ resendStatus: 500 }).impl);
      vi.spyOn(console, "error").mockImplementation(() => {});
      const alert = h.queue.filter((j) => j.type === "email.business_alert");
      expect(await runQueue(alert)).toEqual({ acked: [], retried: ["email.business_alert"] });
      expect((await h.owner.query("SELECT business_notified_at FROM enquiries")).rows[0].business_notified_at).toBeNull();
      const ok = fakeFetch();
      vi.stubGlobal("fetch", ok.impl);
      await runQueue(alert);
      expect(ok.calls).toHaveLength(1);
    });

    it("acks unknown job types instead of retrying forever", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await runQueue([{ type: "nope" } as unknown as Job])).toEqual({ acked: ["nope"], retried: [] });
    });
  });

  describe("unsubscribe", () => {
    it("rejects a tampered token and supports RFC 8058 POST", async () => {
      const good = await signUnsubscribe(h.env.UNSUBSCRIBE_SECRET!, site.tenantId, "Sam@Lead.example");
      const bad = good.slice(0, -2) + (good.endsWith("AA") ? "BB" : "AA");
      expect((await app.request(`/v1/unsubscribe?t=${bad}`, {}, h.env)).status).toBe(400);
      expect((await app.request(`/v1/unsubscribe`, {}, h.env)).status).toBe(400);
      const res = await app.request(`/v1/unsubscribe?t=${encodeURIComponent(good)}`, { method: "POST", body: "List-Unsubscribe=One-Click" }, h.env);
      expect(res.status).toBe(200);
      const { rows } = await h.owner.query("SELECT tenant_id, email FROM email_suppressions");
      expect(rows).toEqual([{ tenant_id: site.tenantId, email: "sam@lead.example" }]);
    });
  });

  describe("follow-up cron", () => {
    it("flags new leads older than 24 h once and enqueues one digest per tenant", async () => {
      await post(body({ name: "Old Lead" }));
      await post(body({ name: "Fresh Lead" }));
      await h.owner.query("UPDATE enquiries SET created_at = now() - interval '25 hours' WHERE name = 'Old Lead'");
      h.queue.length = 0;
      // Tick times are relative to the real clock, because the leads' ages are set in the database.
      const hour = Math.floor(Date.now() / 3600_000) * 3600_000;
      const at = (scheduledTime: number) => {
        const connect = vi.fn(h.deps.connect);
        return { connect, run: () => createScheduled(modules, { connect })({ scheduledTime } as ScheduledController, h.env, {} as ExecutionContext) };
      };
      // Only the first tick of each hour looks: the other three must not open (and so wake) the database.
      for (const minutes of [15, 30, 45]) {
        const quiet = at(hour + minutes * 60_000);
        await quiet.run();
        expect(quiet.connect).not.toHaveBeenCalled();
      }
      expect(h.queue).toHaveLength(0);
      const tick = at(hour).run;
      await tick();
      expect(h.queue).toHaveLength(1);
      expect(h.queue[0]).toMatchObject({ type: "email.overdue_digest", tenantId: site.tenantId });
      await tick();
      expect(h.queue).toHaveLength(1);
      const f = fakeFetch();
      vi.stubGlobal("fetch", f.impl);
      await runQueue(h.queue);
      expect((f.calls[0]!.body as { subject: string }).subject).toBe("1 enquiry has waited over 24 hours");
      expect((f.calls[0]!.body as { text: string }).text).toContain("Old Lead");
    });
  });
});
