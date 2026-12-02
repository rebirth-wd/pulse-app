/**
 * Rich text (D72): what the dashboard's editor produces for a `richtext` field, such as a blog post. It is stored
 * as a small tree, never as HTML, so nothing an owner pastes can put markup or script on a website. `checkRichText`
 * keeps only what is listed here; `richTextToHtml` writes it out with every character escaped.
 *
 * The tree is the editor's own document shape (ProseMirror JSON): `{ type: "doc", content: [...] }`.
 */

export type RichTextMark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "link"; attrs: { href: string } };
export type RichTextNode =
  | { type: "text"; text: string; marks?: RichTextMark[] }
  | { type: "hardBreak" }
  | { type: "horizontalRule" }
  | { type: "image"; attrs: { src: string; alt: string } }
  | { type: "paragraph"; content?: RichTextNode[] }
  | { type: "heading"; attrs: { level: 2 | 3 }; content?: RichTextNode[] }
  | { type: "blockquote"; content?: RichTextNode[] }
  | { type: "bulletList"; content?: RichTextNode[] }
  | { type: "orderedList"; content?: RichTextNode[] }
  | { type: "listItem"; content?: RichTextNode[] };
export type RichTextDoc = { type: "doc"; content: RichTextNode[] };

/** The most text a rich text field holds, in characters, unless the site's config asks for less. */
export const RICH_TEXT_MAX_CHARS = 40_000;
const MAX_NODES = 4000;
const MAX_DEPTH = 8;

const INLINE = new Set(["text", "hardBreak"]);
const BLOCKS = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "horizontalRule",
  "image",
]);
/** What each kind of node may hold. */
const CHILDREN: Record<string, ReadonlySet<string>> = {
  doc: BLOCKS,
  paragraph: INLINE,
  heading: INLINE,
  blockquote: BLOCKS,
  bulletList: new Set(["listItem"]),
  orderedList: new Set(["listItem"]),
  listItem: BLOCKS,
};

/** A link an owner may add: a web page, an email address, a phone number, or a page of the same site. */
export const isSafeHref = (href: string) =>
  href.length <= 600 &&
  (/^https:\/\/[^\s]+$/.test(href) ||
    /^mailto:[^\s]+@[^\s]+$/.test(href) ||
    /^tel:[0-9+() -]+$/.test(href) ||
    /^\/(?!\/)[^\s]*$/.test(href));
const isImageSrc = (src: string) =>
  src.length <= 600 && /^https:\/\/[^\s]+$/.test(src);

export const isRichTextDoc = (v: unknown): v is RichTextDoc =>
  typeof v === "object" &&
  v !== null &&
  (v as { type?: unknown }).type === "doc" &&
  Array.isArray((v as { content?: unknown }).content);

type Count = { nodes: number; chars: number };
type Raw = {
  type?: unknown;
  text?: unknown;
  attrs?: unknown;
  marks?: unknown;
  content?: unknown;
};

function cleanMarks(raw: unknown): RichTextMark[] | string {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return "bad";
  const out: RichTextMark[] = [];
  for (const m of raw as Raw[]) {
    if (m?.type === "bold" || m?.type === "italic") {
      if (!out.some((x) => x.type === m.type)) out.push({ type: m.type });
    } else if (m?.type === "link") {
      const href =
        typeof (m.attrs as { href?: unknown })?.href === "string"
          ? ((m.attrs as { href: string }).href ?? "").trim()
          : "";
      if (!isSafeHref(href))
        return "A link must start with https://, or be an email address, a phone number or a page of this website.";
      if (!out.some((x) => x.type === "link"))
        out.push({ type: "link", attrs: { href } });
    }
    // Any other mark (underline, colour, code) is dropped: the text stays.
  }
  return out;
}

function cleanNode(
  raw: Raw,
  allowed: ReadonlySet<string>,
  depth: number,
  count: Count,
): RichTextNode | null | string {
  if (typeof raw !== "object" || raw === null || typeof raw.type !== "string")
    return "bad";
  if (++count.nodes > MAX_NODES || depth > MAX_DEPTH)
    return "This is too long or too deeply nested. Split it up.";
  // Something the editor cannot make is dropped, with what is inside it.
  if (!allowed.has(raw.type)) return null;
  switch (raw.type) {
    case "text": {
      if (typeof raw.text !== "string" || raw.text === "") return null;
      count.chars += raw.text.length;
      const marks = cleanMarks(raw.marks);
      if (typeof marks === "string") return marks;
      return marks.length
        ? { type: "text", text: raw.text, marks }
        : { type: "text", text: raw.text };
    }
    case "hardBreak":
      return { type: "hardBreak" };
    case "horizontalRule":
      return { type: "horizontalRule" };
    case "image": {
      const a = (raw.attrs ?? {}) as { src?: unknown; alt?: unknown };
      const src = typeof a.src === "string" ? a.src.trim() : "";
      const alt = typeof a.alt === "string" ? a.alt.trim() : "";
      if (!isImageSrc(src))
        return "A picture in the text needs a full address starting with https://";
      if (!alt)
        return "Describe each picture in the text in a few words, for people who can't see it.";
      if (alt.length > 200)
        return "Keep each picture's description under 200 characters.";
      count.chars += alt.length;
      return { type: "image", attrs: { src, alt } };
    }
    default: {
      const content: RichTextNode[] = [];
      if (raw.content !== undefined && !Array.isArray(raw.content))
        return "bad";
      for (const child of (raw.content as Raw[] | undefined) ?? []) {
        const c = cleanNode(child, CHILDREN[raw.type]!, depth + 1, count);
        if (typeof c === "string") return c;
        if (c) content.push(c);
      }
      const inner = content.length ? { content } : {};
      if (raw.type === "heading") {
        const level = (raw.attrs as { level?: unknown })?.level === 3 ? 3 : 2;
        return { type: "heading", attrs: { level }, ...inner };
      }
      return {
        type: raw.type as
          | "paragraph"
          | "blockquote"
          | "bulletList"
          | "orderedList"
          | "listItem",
        ...inner,
      };
    }
  }
}

const hasContent = (nodes: readonly RichTextNode[]): boolean =>
  nodes.some(
    (n) =>
      n.type === "text" ||
      n.type === "image" ||
      n.type === "horizontalRule" ||
      ("content" in n && !!n.content && hasContent(n.content)),
  );

/**
 * Checks what an editor sent. Returns the cleaned document (`null` when it holds no words or pictures) or a
 * message for the owner. Only the node and mark types above survive, with only their listed attributes.
 */
export function checkRichText(
  raw: unknown,
  maxChars: number = RICH_TEXT_MAX_CHARS,
): { doc: RichTextDoc | null } | { problem: string } {
  if (!isRichTextDoc(raw)) return { problem: "Write something here." };
  const count: Count = { nodes: 0, chars: 0 };
  const content: RichTextNode[] = [];
  for (const child of raw.content as Raw[]) {
    const c = cleanNode(child, CHILDREN.doc!, 1, count);
    if (typeof c === "string")
      return {
        problem:
          c === "bad" ? "That text could not be read. Try typing it again." : c,
      };
    if (c) content.push(c);
  }
  const max = Math.min(maxChars, RICH_TEXT_MAX_CHARS);
  if (count.chars > max)
    return {
      problem: `Keep it under ${max.toLocaleString("en-AU")} characters.`,
    };
  // The editor leaves an empty line after a picture or at the end: it is not part of the text.
  while (content.length && !hasContent([content[content.length - 1]!])) content.pop();
  while (content.length && !hasContent([content[0]!])) content.shift();
  return { doc: content.length ? { type: "doc", content } : null };
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ESCAPES[ch]!);

const TAGS: Record<string, string> = {
  paragraph: "p",
  blockquote: "blockquote",
  bulletList: "ul",
  orderedList: "ol",
  listItem: "li",
};

function nodeHtml(n: RichTextNode): string {
  switch (n.type) {
    case "text": {
      let out = escapeHtml(n.text);
      for (const m of n.marks ?? []) {
        if (m.type === "bold") out = `<strong>${out}</strong>`;
        else if (m.type === "italic") out = `<em>${out}</em>`;
        else if (m.type === "link" && isSafeHref(m.attrs.href))
          out = `<a href="${escapeHtml(m.attrs.href)}"${m.attrs.href.startsWith("https://") ? ' rel="noopener"' : ""}>${out}</a>`;
      }
      return out;
    }
    case "hardBreak":
      return "<br>";
    case "horizontalRule":
      return "<hr>";
    case "image":
      return isImageSrc(n.attrs.src)
        ? `<img src="${escapeHtml(n.attrs.src)}" alt="${escapeHtml(n.attrs.alt)}" loading="lazy" decoding="async">`
        : "";
    case "heading": {
      const tag = n.attrs.level === 3 ? "h3" : "h2";
      return `<${tag}>${(n.content ?? []).map(nodeHtml).join("")}</${tag}>`;
    }
    default: {
      const tag = TAGS[n.type];
      return tag
        ? `<${tag}>${(n.content ?? []).map(nodeHtml).join("")}</${tag}>`
        : "";
    }
  }
}

/** The document as HTML for a web page. Every character of the owner's text is escaped. */
export const richTextToHtml = (doc: RichTextDoc | null | undefined): string =>
  doc ? doc.content.map(nodeHtml).join("") : "";

function nodeText(n: RichTextNode): string {
  if (n.type === "text") return n.text;
  if (n.type === "hardBreak") return " ";
  if (n.type === "image" || n.type === "horizontalRule") return "";
  return `${(n.content ?? []).map(nodeText).join("")} `;
}

/** The words alone, for a summary or a search description. `max` cuts at a word and adds "…". */
export function richTextToPlain(
  doc: RichTextDoc | null | undefined,
  max?: number,
): string {
  const text = (doc ? doc.content.map(nodeText).join("") : "")
    .replace(/\s+/g, " ")
    .trim();
  if (!max || text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), Math.floor(max / 2))).trimEnd()}…`;
}
