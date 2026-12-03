"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * The ONE aria-live announcer : route changes, result counts, save
 * confirmations. Visually hidden; polite only — urgent feedback goes through
 * the error toast (assertive).
 */
interface AnnouncerContextValue {
  announce: (message: string) => void;
}

const AnnouncerContext = createContext<AnnouncerContextValue | null>(null);

export function LiveAnnouncer({ children }: { children: React.ReactNode }) {
  const regionRef = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState({ text: "", said: 0 });

  // The same words twice are only announced twice if the region is emptied in between, and the
  // two states have to reach the page separately. Left to React they are one render whose result
  // equals what is already committed, so nothing is written and the save is confirmed silently.
  // The region therefore holds no React children and is written here instead; `said` makes a
  // repeat of the same words a new state.
  const announce = useCallback((next: string) => {
    setMessage((current) => ({ text: next, said: current.said + 1 }));
  }, []);

  useEffect(() => {
    const region = regionRef.current;
    if (!region || !message.text) return;
    region.textContent = "";
    const frame = requestAnimationFrame(() => {
      region.textContent = message.text;
    });
    return () => cancelAnimationFrame(frame);
  }, [message]);

  const value = useMemo(() => ({ announce }), [announce]);

  return (
    <AnnouncerContext.Provider value={value}>
      {children}
      <div
        ref={regionRef}
        aria-live="polite"
        role="status"
        className="sr-only"
        data-testid="live-announcer"
      />
    </AnnouncerContext.Provider>
  );
}

export function useAnnouncer(): AnnouncerContextValue {
  const ctx = useContext(AnnouncerContext);
  if (!ctx) throw new Error("useAnnouncer must be used inside LiveAnnouncer");
  return ctx;
}
