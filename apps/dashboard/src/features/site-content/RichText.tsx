/**
 * The text editor for a `richtext` field (D72): headings, bold, italic, lists, quotes, links and pictures. Loaded
 * only when a form has such a field. What it produces is the editor's own document tree; the API keeps only the
 * parts listed in `checkRichText` (@rebirth-wd/shared), so nothing pasted here can put markup on a website.
 */
import type { RichTextDoc } from "@rebirth-wd/shared";
import Image from "@tiptap/extension-image";
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useState } from "react";
import { UploadButton } from "./uploads";
import { toHref } from "./values";
import "./rich-text.css";

const EMPTY: RichTextDoc = { type: "doc", content: [] };

type Props = {
  id: string;
  labelId: string;
  value: RichTextDoc | null;
  invalid: boolean;
  describedBy: string | undefined;
  onChange(value: RichTextDoc): void;
};

export default function RichText({
  id,
  labelId,
  value,
  invalid,
  describedBy,
  onChange,
}: Props) {
  const [panel, setPanel] = useState<"link" | "image" | null>(null);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        code: false,
        codeBlock: false,
        strike: false,
        underline: false,
        link: {
          openOnClick: false,
          autolink: true,
          protocols: ["https", "mailto", "tel"],
          HTMLAttributes: { rel: "noopener", target: null },
        },
      }),
      Image.configure({ allowBase64: false }),
    ],
    content: value ?? EMPTY,
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
        class: "pulse-rich__text",
        ...(invalid ? { "aria-invalid": "true" } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getJSON() as RichTextDoc),
  });
  if (!editor) return <div className="pulse-rich" aria-busy="true" />;
  return (
    <div className="pulse-rich" data-rich-text>
      <Toolbar
        editor={editor}
        panel={panel}
        setPanel={setPanel}
        controls={`${id}-panel`}
      />
      {panel === "link" ? (
        <LinkPanel
          id={`${id}-panel`}
          editor={editor}
          close={() => setPanel(null)}
        />
      ) : null}
      {panel === "image" ? (
        <ImagePanel
          id={`${id}-panel`}
          editor={editor}
          close={() => setPanel(null)}
        />
      ) : null}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({
  editor,
  panel,
  setPanel,
  controls,
}: {
  editor: Editor;
  panel: "link" | "image" | null;
  setPanel(p: "link" | "image" | null): void;
  controls: string;
}) {
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
    }),
  });
  const run =
    (fn: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) =>
    () =>
      void fn(editor.chain().focus()).run();
  const Button = ({
    label,
    pressed,
    onClick,
    text,
  }: {
    label: string;
    pressed?: boolean;
    onClick(): void;
    text: string;
  }) => (
    <button
      type="button"
      className="ds-button ds-button--ghost pulse-rich__tool"
      aria-label={label}
      title={label}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      onClick={onClick}
    >
      <span aria-hidden="true">{text}</span>
    </button>
  );
  return (
    <div
      className="pulse-rich__tools"
      role="toolbar"
      aria-label="Text formatting"
      // A mouse press on a tool must not take the cursor out of the text, or the next keys typed are lost.
      onMouseDown={(e) => e.preventDefault()}
    >
      <Button
        label="Heading"
        text="H2"
        pressed={on.h2}
        onClick={run((c) => c.toggleHeading({ level: 2 }))}
      />
      <Button
        label="Smaller heading"
        text="H3"
        pressed={on.h3}
        onClick={run((c) => c.toggleHeading({ level: 3 }))}
      />
      <Button
        label="Bold"
        text="B"
        pressed={on.bold}
        onClick={run((c) => c.toggleBold())}
      />
      <Button
        label="Italic"
        text="I"
        pressed={on.italic}
        onClick={run((c) => c.toggleItalic())}
      />
      <Button
        label="Bullet list"
        text="• List"
        pressed={on.bullets}
        onClick={run((c) => c.toggleBulletList())}
      />
      <Button
        label="Numbered list"
        text="1. List"
        pressed={on.numbers}
        onClick={run((c) => c.toggleOrderedList())}
      />
      <Button
        label="Quote"
        text="“ ”"
        pressed={on.quote}
        onClick={run((c) => c.toggleBlockquote())}
      />
      <button
        type="button"
        className="ds-button ds-button--ghost pulse-rich__tool"
        aria-pressed={on.link}
        aria-expanded={panel === "link"}
        aria-controls={controls}
        onClick={() => setPanel(panel === "link" ? null : "link")}
      >
        Link
      </button>
      <button
        type="button"
        className="ds-button ds-button--ghost pulse-rich__tool"
        aria-expanded={panel === "image"}
        aria-controls={controls}
        onClick={() => setPanel(panel === "image" ? null : "image")}
      >
        Picture
      </button>
      <Button label="Undo" text="↶" onClick={run((c) => c.undo())} />
      <Button label="Redo" text="↷" onClick={run((c) => c.redo())} />
    </div>
  );
}

function LinkPanel({
  id,
  editor,
  close,
}: {
  id: string;
  editor: Editor;
  close(): void;
}) {
  const current =
    (editor.getAttributes("link") as { href?: string }).href ?? "";
  const [href, setHref] = useState(current);
  const [error, setError] = useState<string | null>(null);
  function apply() {
    const safe = toHref(href);
    if (!safe) {
      setError(
        "Enter a web address starting with https://, an email address, or a page of this website like /about/.",
      );
      return;
    }
    const chain = editor.chain().focus().extendMarkRange("link");
    // With nothing selected the address itself becomes the linked words.
    if (editor.state.selection.empty && !current)
      chain
        .insertContent({
          type: "text",
          text: safe.replace(/^(mailto:|tel:)/, ""),
          marks: [{ type: "link", attrs: { href: safe } }],
        })
        .run();
    else chain.setLink({ href: safe }).run();
    close();
  }
  return (
    <div className="pulse-rich__panel" id={id} role="group" aria-label="Link">
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-href`}>
          Where the link goes
        </label>
        <input
          className="ds-input"
          id={`${id}-href`}
          type="text"
          inputMode="url"
          maxLength={600}
          placeholder="https://"
          value={href}
          autoFocus
          onChange={(e) => setHref(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            }
          }}
          {...(error
            ? { "aria-invalid": true, "aria-describedby": `${id}-err` }
            : {})}
        />
        {error ? (
          <span className="ds-error" id={`${id}-err`}>
            {error}
          </span>
        ) : null}
      </div>
      <div className="pulse-row">
        <button
          type="button"
          className="ds-button ds-button--soft"
          onClick={apply}
        >
          {current ? "Change link" : "Add link"}
        </button>
        {current ? (
          <button
            type="button"
            className="ds-button ds-button--ghost"
            onClick={() => {
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
              close();
            }}
          >
            Remove link
          </button>
        ) : null}
        <button
          type="button"
          className="ds-button ds-button--ghost"
          onClick={close}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function ImagePanel({
  id,
  editor,
  close,
}: {
  id: string;
  editor: Editor;
  close(): void;
}) {
  const [src, setSrc] = useState("");
  const [alt, setAlt] = useState("");
  const [uploaded, setUploaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function add() {
    const url = src.trim();
    if (!/^https:\/\/\S+$/.test(url))
      return setError(
        "Upload a picture, or enter its full address starting with https://",
      );
    if (!alt.trim())
      return setError(
        "Describe the picture in a few words, for people who can't see it.",
      );
    editor.chain().focus().setImage({ src: url, alt: alt.trim() }).run();
    close();
  }
  return (
    <div
      className="pulse-rich__panel"
      id={id}
      role="group"
      aria-label="Picture"
    >
      <UploadButton
        id={`${id}-file`}
        label={src ? "Upload a different picture" : "Upload a picture"}
        onUploaded={(url) => {
          setSrc(url);
          setUploaded(true);
        }}
      />
      {uploaded ? (
        <p className="ds-hint" role="status">
          Picture uploaded. Describe it, then add it to the text.
        </p>
      ) : null}
      <div className="pulse-content__pair">
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-src`}>
            Picture web address
          </label>
          <input
            className="ds-input"
            id={`${id}-src`}
            type="url"
            inputMode="url"
            maxLength={600}
            placeholder="https://"
            value={src}
            onChange={(e) => setSrc(e.target.value)}
          />
        </div>
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-alt`}>
            Describe the picture
          </label>
          <input
            className="ds-input"
            id={`${id}-alt`}
            maxLength={200}
            value={alt}
            onChange={(e) => setAlt(e.target.value)}
          />
        </div>
      </div>
      {error ? (
        <p className="ds-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pulse-row">
        <button
          type="button"
          className="ds-button ds-button--soft"
          onClick={add}
        >
          Add picture
        </button>
        <button
          type="button"
          className="ds-button ds-button--ghost"
          onClick={close}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
