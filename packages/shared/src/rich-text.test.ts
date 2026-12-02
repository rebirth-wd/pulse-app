import { describe, expect, it } from "vitest";
import {
  checkRichText,
  richTextToHtml,
  richTextToPlain,
  type RichTextDoc,
} from "./rich-text";
import { slugify } from "./content";
import { checkValues, shapeValues, type SiteField } from "./site-config";

const p = (...content: unknown[]) => ({ type: "paragraph", content });
const t = (text: string, marks?: unknown[]) => ({
  type: "text",
  text,
  ...(marks ? { marks } : {}),
});
const doc = (...content: unknown[]) => ({ type: "doc", content });
const clean = (raw: unknown) => {
  const r = checkRichText(raw);
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
};

describe("checkRichText", () => {
  it("keeps what the editor can make and nothing else", () => {
    const out = clean(
      doc(
        {
          type: "heading",
          attrs: { level: 1, style: "color:red" },
          content: [t("Hello")],
        },
        p(
          t("Bold", [
            { type: "bold" },
            { type: "underline" },
            { type: "bold" },
          ]),
          { type: "hardBreak" },
          t("link", [
            {
              type: "link",
              attrs: {
                href: " https://example.com/a ",
                target: "_blank",
                onclick: "x()",
              },
            },
          ]),
        ),
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [p(t("one"))] }],
        },
        { type: "codeBlock", content: [t("<script>alert(1)</script>")] },
        {
          type: "image",
          attrs: {
            src: "https://img.example/a.jpg",
            alt: "A kitchen",
            onerror: "x()",
          },
        },
        { type: "horizontalRule" },
      ),
    );
    expect(out).toEqual({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Hello" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Bold", marks: [{ type: "bold" }] },
            { type: "hardBreak" },
            {
              type: "text",
              text: "link",
              marks: [
                { type: "link", attrs: { href: "https://example.com/a" } },
              ],
            },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "one" }] },
              ],
            },
          ],
        },
        {
          type: "image",
          attrs: { src: "https://img.example/a.jpg", alt: "A kitchen" },
        },
        { type: "horizontalRule" },
      ],
    });
  });

  it("drops empty lines at the start and end, and keeps one in the middle", () => {
    expect(clean(doc(p(), p(t("a")), p(), p(t("b")), p(), { type: "paragraph" }))).toEqual({ type: "doc", content: [p(t("a")), { type: "paragraph" }, p(t("b"))] });
  });

  it("is empty when it holds no words or pictures", () => {
    expect(clean(doc())).toBeNull();
    expect(
      clean(
        doc(
          p(),
          { type: "paragraph" },
          {
            type: "bulletList",
            content: [{ type: "listItem", content: [p()] }],
          },
        ),
      ),
    ).toBeNull();
  });

  it.each([
    ["javascript:alert(1)"],
    ["http://example.com"],
    ["//evil.example"],
    ["data:text/html,x"],
    [" JaVaScRiPt:alert(1)"],
  ])("refuses the link %s", (href) => {
    expect(
      checkRichText(doc(p(t("x", [{ type: "link", attrs: { href } }])))),
    ).toEqual({
      problem: expect.stringContaining("A link must start with https://"),
    });
  });

  it("allows email, phone and same-site links", () => {
    for (const href of [
      "mailto:hi@example.com",
      "tel:+61 7 5550 1234",
      "/get-a-quote/",
    ])
      expect(
        clean(doc(p(t("x", [{ type: "link", attrs: { href } }])))),
      ).not.toBeNull();
  });

  it("needs a described https picture", () => {
    expect(
      checkRichText(
        doc({
          type: "image",
          attrs: { src: "https://img.example/a.jpg", alt: " " },
        }),
      ),
    ).toEqual({ problem: expect.stringContaining("Describe each picture") });
    expect(
      checkRichText(
        doc({
          type: "image",
          attrs: { src: "data:image/png;base64,AAAA", alt: "x" },
        }),
      ),
    ).toEqual({ problem: expect.stringContaining("https://") });
  });

  it("refuses what is not a document, too long or too deep", () => {
    expect(checkRichText("<p>hi</p>")).toHaveProperty("problem");
    expect(checkRichText({ type: "doc", content: "x" })).toHaveProperty(
      "problem",
    );
    expect(checkRichText(doc(p(t("x".repeat(50)))), 40)).toEqual({
      problem: "Keep it under 40 characters.",
    });
    let deep: unknown = p(t("x"));
    for (let i = 0; i < 12; i++) deep = { type: "blockquote", content: [deep] };
    expect(checkRichText(doc(deep))).toEqual({
      problem: expect.stringContaining("too long or too deeply nested"),
    });
    expect(
      checkRichText(doc(...Array.from({ length: 2100 }, () => p(t("x"))))),
    ).toHaveProperty("problem");
  });
});

describe("richTextToHtml", () => {
  it("writes the document with every character escaped", () => {
    const d = clean(
      doc(
        {
          type: "heading",
          attrs: { level: 3 },
          content: [t(`<b>"Tom & Jerry's"</b>`)],
        },
        p(
          t("a", [{ type: "bold" }, { type: "italic" }]),
          t(" b", [
            { type: "link", attrs: { href: "https://example.com/?a=1&b=2" } },
          ]),
        ),
        {
          type: "image",
          attrs: { src: "https://img.example/a.jpg", alt: `"quoted"` },
        },
      ),
    );
    expect(richTextToHtml(d)).toBe(
      `<h3>&lt;b&gt;&quot;Tom &amp; Jerry&#39;s&quot;&lt;/b&gt;</h3><p><em><strong>a</strong></em><a href="https://example.com/?a=1&amp;b=2" rel="noopener"> b</a></p><img src="https://img.example/a.jpg" alt="&quot;quoted&quot;" loading="lazy" decoding="async">`,
    );
    expect(richTextToHtml(null)).toBe("");
  });

  it("drops a link or picture that was not checked", () => {
    const bad = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "x",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
          ],
        },
        { type: "image", attrs: { src: "javascript:alert(1)", alt: "x" } },
      ],
    } as RichTextDoc;
    expect(richTextToHtml(bad)).toBe("<p>x</p>");
  });
});

describe("richTextToPlain", () => {
  it("gives the words, cut at a word", () => {
    const d = clean(
      doc(
        {
          type: "heading",
          attrs: { level: 2 },
          content: [t("Our new showroom")],
        },
        p(t("Opens in March."), { type: "hardBreak" }, t("Come and see.")),
      ),
    );
    expect(richTextToPlain(d)).toBe(
      "Our new showroom Opens in March. Come and see.",
    );
    expect(richTextToPlain(d, 24)).toBe("Our new showroom Opens…");
    expect(richTextToPlain(null)).toBe("");
  });
});

describe("richtext and slug fields", () => {
  const fields: SiteField[] = [
    { key: "body", label: "Post", type: "richtext", required: true },
    { key: "slug", label: "Address", type: "slug", required: false },
  ];
  it("checks them on the way in", () => {
    expect(
      checkValues(fields, { body: doc(p()), slug: "Not A Slug" }).problems,
    ).toEqual({
      body: "Add post.",
      slug: "Use lower-case letters, numbers and hyphens, like our-new-showroom.",
    });
    const ok = checkValues(fields, {
      body: doc(p(t("Hi", [{ type: "code" }]))),
      slug: "our-new-showroom",
    });
    expect(ok.problems).toEqual({});
    expect(ok.values).toEqual({
      body: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Hi" }] },
        ],
      },
      slug: "our-new-showroom",
    });
    expect(checkValues(fields, { body: "plain text" }).problems.body).toBe(
      "Write something here.",
    );
  });
  it("returns a stored document as it is, and nothing that is not one", () => {
    const stored = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
    };
    expect(shapeValues(fields, { body: stored }).body).toBe(stored);
    expect(
      shapeValues(fields, { body: "<p>old</p>", slug: "Bad Slug" }),
    ).toEqual({ body: null, slug: null });
  });
  it("makes a slug from a title", () => {
    expect(slugify("Our New Showroom!")).toBe("our-new-showroom");
    expect(slugify("  Café & Crème — 2026  ")).toBe("cafe-creme-2026");
    expect(slugify("!!!")).toBe("");
    expect(slugify("a".repeat(100)).length).toBe(80);
  });
});
