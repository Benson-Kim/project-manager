"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CLOSES, menuItemsIn, stepMenuFocus } from "./menu";

const EDGE = 8;

/** Where a right-click opened a menu, or under the element when the keyboard opened it. */
export function menuPoint(event: React.MouseEvent | MouseEvent): { x: number; y: number } {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY };
  const target = event.currentTarget ?? event.target;
  if (!(target instanceof Element)) return { x: EDGE, y: EDGE };
  const { left, bottom } = target.getBoundingClientRect();
  return { x: left, y: bottom };
}

/**
 * A menu opened at a point, as a right-click opens one. It takes the same <MenuButton> items as <Menu>:
 * arrows, Home and End move focus; Escape, Tab, a click elsewhere, the wheel or a resize closes it,
 * since the point it opened at no longer means anything; focus goes back where it was. Inside a
 * modal dialog pass the dialog's body as `container`, so the menu sits within what the dialog
 * keeps usable.
 */
export function ContextMenu({
  at,
  label,
  onClose,
  container,
  children,
}: {
  at: { x: number; y: number };
  label: string;
  onClose: () => void;
  /** Where the menu is put in the page; the page's body unless given. */
  container?: HTMLElement | null;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  /** Set while the menu hands the focus back, so that blur is not taken for leaving it. */
  const leaving = useRef(false);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.style.left = "0px";
    panel.style.top = "0px";
    // A transformed ancestor (a centred dialog) holds fixed boxes, so offsets start at its corner.
    const { width, height, left, top } = panel.getBoundingClientRect();
    const x = Math.max(EDGE, Math.min(at.x, window.innerWidth - width - EDGE));
    const y = Math.max(EDGE, Math.min(at.y, window.innerHeight - height - EDGE));
    panel.style.left = `${x - left}px`;
    panel.style.top = `${y - top}px`;
  }, [at]);

  useEffect(() => {
    leaving.current = false;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menuItemsIn(panelRef.current)[0]?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) close.current();
    };
    const onMoved = () => close.current();
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onMoved);
    window.addEventListener("wheel", onMoved, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onMoved);
      window.removeEventListener("wheel", onMoved);
      // In development React runs this twice: handing the focus back must not close the menu.
      leaving.current = true;
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      aria-label={label}
      style={{ left: at.x, top: at.y }}
      className="fixed z-(--z-dropdown) max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] min-w-48 overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface shadow-lg"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close.current();
          return;
        }
        stepMenuFocus(event, menuItemsIn(panelRef.current));
      }}
      onBlur={(event) => {
        if (leaving.current) return;
        if (!panelRef.current?.contains(event.relatedTarget as Node)) close.current();
      }}
      onClick={(event) => {
        // Close on the bubble, after the item's own onClick: the parent unmounts this menu when
        // it closes, and a trusted click flushes that unmount synchronously, so closing in the
        // capture phase would remove the item before its handler ever ran.
        if ((event.target as HTMLElement).closest(CLOSES)) close.current();
      }}
    >
      {children}
    </div>,
    container ?? document.body,
  );
}
