import { useEffect, useRef, useState } from "react";
import { useToast } from "./toast";

/** A code in a box with a "Copy code" button. Falls back to selecting the text if the clipboard is blocked. */
export function CopyCode({ code, label = "Copy code" }: { code: string; label?: string }) {
  const toast = useToast();
  const ref = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast("Code copied");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      const sel = window.getSelection();
      if (ref.current && sel) {
        sel.selectAllChildren(ref.current);
        toast("Press Ctrl+C or Cmd+C to copy the selected code");
      }
    }
  };
  return (
    <div className="pulse-copy">
      <code ref={ref}>{code}</code>
      <button type="button" className="ds-button ds-button--accent" onClick={copy}>
        {copied ? "Copied" : label}
      </button>
    </div>
  );
}
