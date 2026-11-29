import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const ToastContext = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

/**
 * One polite live region for action results ("Sam marked as contacted"). While a modal <dialog> is open,
 * everything outside it is inert (not shown, not announced), so the region moves into the open dialog.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState("");
  const [host, setHost] = useState<Element | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((m: string) => {
    setHost(document.querySelector("dialog[open]"));
    setMsg(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(""), 4000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const region = (
    <div role="status" aria-live="polite" className={msg ? "ds-toast" : "ds-visually-hidden"}>
      {msg}
    </div>
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      {host?.isConnected ? createPortal(region, host) : region}
    </ToastContext.Provider>
  );
}
