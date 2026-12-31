"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { datasheet } from "@/lib/messages/common";
import { AnchoredPanel } from "../dialog";
import { CELL_CLAMP, panelPosition, RICH_TEXT_BODY, type PanelPosition } from "./datasheet";
import { useClipped } from "./use-clipped";

/** Blanks the corner the "…" sits in, so it needs no background of its own on any row colour. */
export const CLIP_MASK =
  "data-clipped:[mask-image:linear-gradient(black,black),linear-gradient(black,black)] " +
  "data-clipped:[mask-size:100%_100%,2rem_1lh] data-clipped:[mask-repeat:no-repeat] " +
  "data-clipped:[mask-position:0_0,right_0_bottom_var(--cell-pad,0px)] " +
  "data-clipped:[mask-composite:exclude] print:[mask-image:none]";

const MARK = "absolute right-0 w-8 text-center text-sm text-ink-muted print:hidden";

export function ClipMark({ className = "bottom-0" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="cell-clipped"
      className={`pointer-events-none h-[1lh] ${MARK} ${className}`}
    >
      …
    </span>
  );
}

/**
 * Keeps a cell open after focus leaves it by pointer until that press is over, so the rows below
 * don't move under it. It waits for mouseup: on touch, pointerup comes before focus moves.
 */
export function useHeldOpen() {
  const [open, setOpen] = useState(false);
  const stop = useRef<() => void>(() => {});
  const pressed = useRef(false);
  useEffect(() => () => stop.current(), []);

  const onFocus = useCallback(() => {
    stop.current();
    pressed.current = false;
    setOpen(true);
    const down = () => (pressed.current = true);
    const up = () => (pressed.current = false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("keydown", up, true);
    window.addEventListener("click", up, true);
    stop.current = () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("keydown", up, true);
      window.removeEventListener("click", up, true);
    };
  }, []);

  const onBlur = useCallback(() => {
    const finish = () => {
      stop.current();
      setOpen(false);
    };
    if (!pressed.current) {
      finish();
      return;
    }
    let timer: number | undefined;
    const release = () => (timer = window.setTimeout(finish, 0));
    window.addEventListener("mouseup", release, { capture: true, once: true });
    window.addEventListener("pointercancel", finish, { capture: true, once: true });
    const unlisten = stop.current;
    stop.current = () => {
      unlisten();
      window.clearTimeout(timer);
      window.removeEventListener("mouseup", release, true);
      window.removeEventListener("pointercancel", finish, true);
    };
  }, []);

  return { open, onFocus, onBlur };
}

const contain = (event: React.SyntheticEvent) => event.stopPropagation();

/** A read-only cell's text, cut at the line limit; its "…" opens the whole of it. */
export function ClampedCell({
  name,
  rich,
  children,
}: {
  name: { column: string; row: string };
  rich: boolean;
  children: React.ReactNode;
}) {
  const [box, clipped] = useClipped<HTMLDivElement>(children);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<PanelPosition | null>(null);
  const label = datasheet.showAll(name.column, name.row);

  const place = useCallback(() => {
    const cell = buttonRef.current?.closest("td")?.getBoundingClientRect();
    if (cell) {
      setPosition(
        panelPosition(
          cell,
          { width: window.innerWidth, height: window.innerHeight },
          { minWidth: 360, minBelow: 240 },
        ),
      );
    }
  }, []);
  const close = () => setPosition(null);

  const shown = position !== null;
  useEffect(() => {
    if (!shown) return;
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [shown, place]);

  return (
    <div className="relative inline-block max-w-full align-middle">
      <div
        ref={box}
        data-testid="cell-clamp"
        data-clipped={clipped || undefined}
        className={`${CELL_CLAMP} ${CLIP_MASK} ${rich ? RICH_TEXT_BODY : ""}`}
      >
        {children}
      </div>
      <span className="contents" onClick={contain} onKeyDown={contain}>
        {clipped ? (
          <button
            ref={buttonRef}
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={shown}
            onClick={() => (shown ? close() : place())}
            className={`flex min-h-mini min-w-mini items-end justify-center rounded-md hover:bg-surface-sunken bottom-0 ${MARK}`}
          >
            …
          </button>
        ) : null}
        {position ? (
          <AnchoredPanel
            open
            title={label}
            testId="cell-full-text"
            style={{
              left: position.left,
              width: position.width,
              top: position.top,
              bottom: position.bottom,
              maxHeight: position.maxHeight,
            }}
            onEscape={close}
            onOutside={(target) => {
              if (!(target && buttonRef.current?.contains(target))) close();
            }}
          >
            <div
              className={`text-sm wrap-anywhere text-ink [&_img]:max-w-full ${rich ? "" : "whitespace-pre-line"}`}
            >
              {children}
            </div>
          </AnchoredPanel>
        ) : null}
      </span>
    </div>
  );
}
