/**
 * Image uploads for a site's content (D72). The Content page says which site is being edited and whether storage
 * is set up; a field or the text editor asks for an upload without knowing either.
 */
import { CONTENT_IMAGE_TYPES, PulseApiError } from "@rebirth-wd/shared";
import { createContext, useContext, useRef, useState } from "react";
import { useApi } from "../../lib/api";

export type Uploads = { siteId: string; enabled: boolean; maxBytes: number };
const OFF: Uploads = { siteId: "", enabled: false, maxBytes: 0 };
export const UploadsContext = createContext<Uploads>(OFF);

const UPLOAD_ERRORS: Record<string, string> = {
  too_large: "That image is too big.",
  not_an_image:
    "That file isn't an image we can use. Try a JPEG, PNG, WebP or AVIF.",
  uploads_off:
    "Image uploads aren't switched on yet. Paste the image's web address instead.",
};

/** An "Upload an image" button for one place. `onUploaded` gets the image's public address. */
export function UploadButton({
  id,
  label,
  onUploaded,
}: {
  id: string;
  label: string;
  onUploaded(url: string): void;
}) {
  const api = useApi();
  const uploads = useContext(UploadsContext);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (!uploads.enabled) return null;
  const mb = Math.round(uploads.maxBytes / 1024 / 1024);
  async function upload(f: File | undefined) {
    if (!f) return;
    setFailed(null);
    if (f.size > uploads.maxBytes) {
      setFailed(`That image is too big. Keep it under ${mb} MB.`);
      return;
    }
    setBusy(true);
    try {
      onUploaded((await api.uploadSiteImage(uploads.siteId, f)).url);
    } catch (e) {
      setFailed(
        (e instanceof PulseApiError && UPLOAD_ERRORS[e.code]) ||
          "The upload didn't work. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }
  return (
    <div className="pulse-stack">
      <div className="pulse-row">
        <input
          ref={file}
          id={id}
          className="ds-visually-hidden"
          type="file"
          tabIndex={-1}
          aria-hidden="true"
          accept={CONTENT_IMAGE_TYPES.join(",")}
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        <button
          type="button"
          className="ds-button ds-button--soft"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          {busy ? "Uploading…" : label}
        </button>
        <span className="ds-hint">JPEG, PNG, WebP or AVIF, up to {mb} MB.</span>
      </div>
      {failed ? (
        <p className="ds-error" role="alert">
          {failed}
        </p>
      ) : null}
    </div>
  );
}
