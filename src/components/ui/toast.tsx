"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { sessionMessage, useSessionEnded } from "@/lib/auth/session-ended";
import { actions as actionsMessages } from "@/lib/messages/common";

/**
 * The ONE toast system . success/info 4 s, warning 6 s, error sticky.
 * Max 3 visible (older ones drop first). Optional single action (e.g. undo).
 */
export type ToastVariant = "success" | "info" | "warning" | "error";

export interface ToastInput {
  variant: ToastVariant;
  title: string;
  action?: { label: string; onAction: () => void };
  /** Stays until closed (e.g. a due to-do alarm), whatever the variant. */
  persist?: boolean;
}

interface Toast extends ToastInput {
  id: number;
}

interface ToastContextValue {
  toast: (input: ToastInput) => void;
  /** Takes every toast down, as when the person signs out. */
  clear: () => void;
  /** Takes the errors down, as when the person leaves the page they were about; alarms stay. */
  clearErrors: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/** Native pointer-downs that started on a toast (see isToastInteraction). */
const toastPointerDowns = new WeakSet<Event>();

/**
 * Whether an overlay's "interact outside" event began on a toast, so a sheet or
 * dialog stays open when a toast is closed or used. Radix decides on the click,
 * when the toast may already be gone from the DOM, so the pointer-down event
 * itself is remembered rather than the element.
 */
export function isToastInteraction(event: CustomEvent<{ originalEvent: Event }>): boolean {
  return toastPointerDowns.has(event.detail.originalEvent);
}

const AUTO_DISMISS_MS: Record<ToastVariant, number | null> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: null,
};

const variantStyles: Record<ToastVariant, string> = {
  success: "border-success bg-success-soft text-ink",
  info: "border-accent bg-accent-soft text-ink",
  warning: "border-warning bg-warning-soft text-ink",
  error: "border-danger bg-danger-soft text-ink",
};

export function Toaster({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-2), { ...input, id }]);
      const timeout = input.persist ? null : AUTO_DISMISS_MS[input.variant];
      if (timeout !== null) {
        setTimeout(() => dismiss(id), timeout);
      }
    },
    [dismiss],
  );

  const clear = useCallback(() => setToasts([]), []);
  const clearErrors = useCallback(
    () => setToasts((current) => current.filter((t) => t.variant !== "error" || t.persist)),
    [],
  );
  const value = useMemo(() => ({ toast, clear, clearErrors }), [toast, clear, clearErrors]);
  const ended = useSessionEnded();
  const shown = toasts.map((t) =>
    t.variant === "error" ? { ...t, title: sessionMessage(t.title, ended) } : t,
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="toast-region pointer-events-none fixed inset-x-0 bottom-0 z-(--z-toast) flex flex-col items-center gap-2 p-4 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:items-end sm:pb-4 print:hidden"
        role="region"
        aria-label="Notifications"
        onPointerDownCapture={(event) => toastPointerDowns.add(event.nativeEvent)}
      >
        <div aria-live="polite" className="sr-only">
          {shown
            .filter((t) => t.variant !== "error")
            .map((t) => t.title)
            .join(" ")}
        </div>
        <div aria-live="assertive" className="sr-only">
          {shown
            .filter((t) => t.variant === "error")
            .map((t) => t.title)
            .join(" ")}
        </div>
        {shown.map((t) => (
          <div
            key={t.id}
            data-testid={`toast-${t.variant}`}
            className={`pointer-events-auto flex w-full max-w-sm max-sm:not-last:hidden items-center gap-3 rounded-md border-l-4 p-2 pl-3 shadow-lg ${variantStyles[t.variant]}`}
          >
            <p className="flex-1 text-sm">{t.title}</p>
            {t.action ? (
              <button
                type="button"
                className="min-h-control px-2 text-sm font-medium text-accent"
                onClick={() => {
                  t.action?.onAction();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={actionsMessages.close}
              className="flex size-control items-center justify-center text-ink-muted"
              onClick={() => dismiss(t.id)}
            >
              <svg viewBox="0 0 16 16" className="size-4" fill="none" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside Toaster");
  return ctx;
}
