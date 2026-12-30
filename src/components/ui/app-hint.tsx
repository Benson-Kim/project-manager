"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shiftIntoView } from "@/components/ui/popover-placement";
import { inArea, overHint } from "@/components/ui/toolbar-hint";

/**
 * App-wide help: any element with a `data-help` attribute shows those words in a bubble under it,
 * after a short hover or at once on keyboard focus. A `HelpHint` button also opens and closes its
 * bubble when pressed, which is what touch and pen use. Mounted once in the shell.
 *
 * It keeps to the toolbar hint's behaviour (ADR-0042, WCAG 1.4.13) but watches the whole page, and
 * reads its own attribute so that a toolbar's `data-hint` never shows two bubbles. The bubble is
 * aria-hidden: the target must carry the same words, or a label of its own, for a screen reader.
 */
const HINT_DELAY_MS = 450;
const WARM_MS = 300;
const GAP_PX = 6;
const EDGE_PX = 8;

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/**
 * Where the bubble sits in the viewport: centred under its target and kept inside the window, or
 * flipped above the target when it would fall off the bottom.
 */
export function appHintPlacement(
  target: Box,
  bubbleWidth: number,
  bubbleHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const centre = (target.left + target.right) / 2 - bubbleWidth / 2;
  const left = centre + shiftIntoView(centre, centre + bubbleWidth, viewportWidth);
  const below = target.bottom + GAP_PX;
  const up =
    below + bubbleHeight > viewportHeight - EDGE_PX &&
    target.top - GAP_PX - bubbleHeight >= EDGE_PX;
  const top = up ? target.top - GAP_PX - bubbleHeight : below;
  return { left, top };
}

/** The nearest element that carries a non-empty `data-help`, or null. */
function hintTargetOf(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest<HTMLElement>("[data-help]");
  return el && el.dataset.help ? el : null;
}

/** Whether pressing it is only for its help, so a press opens the bubble instead of closing it. */
const opensOnPress = (target: HTMLElement) => target.hasAttribute("data-help-press");

interface Shown {
  target: HTMLElement;
  hover: boolean;
  focus: boolean;
}

export function AppHintLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    let warmUntil = 0;
    let hovered: HTMLElement | null = null;
    // Clicked or dismissed: no hover hint for it until the pointer leaves it.
    let suppressed: HTMLElement | null = null;
    let mouse = { x: Number.NaN, y: Number.NaN };

    const update = (next: Shown | null) => {
      shownRef.current = next;
      setShown(next);
    };
    const show = (target: HTMLElement, source: "hover" | "focus") => {
      const current = shownRef.current?.target === target ? shownRef.current : null;
      update({
        target,
        hover: source === "hover" || (current?.hover ?? false),
        focus: source === "focus" || (current?.focus ?? false),
      });
    };
    const drop = (source: "hover" | "focus") => {
      const current = shownRef.current;
      if (!current) return;
      const next = { ...current, [source]: false };
      if (source === "hover") warmUntil = performance.now() + WARM_MS;
      update(next.hover || next.focus ? next : null);
    };
    const hide = () => {
      window.clearTimeout(timer);
      update(null);
    };

    const enter = (target: HTMLElement) => {
      hovered = target;
      window.clearTimeout(timer);
      if (target === suppressed) return;
      if (shownRef.current || performance.now() < warmUntil) show(target, "hover");
      else timer = window.setTimeout(() => show(target, "hover"), HINT_DELAY_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      if (event.screenX === mouse.x && event.screenY === mouse.y) return;
      mouse = { x: event.screenX, y: event.screenY };
      const target = hintTargetOf(event.target);
      if (target && target !== hovered) enter(target);
      const current = shownRef.current;
      const bubble = bubbleRef.current;
      if (!current?.hover || !bubble) return;
      // Stay while the pointer is over the target, the bubble, or the gap between them.
      if (
        !overHint(
          event.clientX,
          event.clientY,
          current.target.getBoundingClientRect(),
          bubble.getBoundingClientRect(),
        )
      ) {
        drop("hover");
      }
    };
    const onPointerOut = (event: PointerEvent) => {
      const target = hintTargetOf(event.target);
      if (!target || target.contains(event.relatedTarget as Node | null)) return;
      if (hovered === target) hovered = null;
      if (suppressed === target) suppressed = null;
      window.clearTimeout(timer);
      if (!event.relatedTarget) drop("hover");
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = hintTargetOf(event.target);
      if (target && target.matches(":focus-visible")) show(target, "focus");
    };
    const onFocusOut = (event: FocusEvent) => {
      const target = hintTargetOf(event.target);
      if (target && shownRef.current?.target === target) drop("focus");
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = hintTargetOf(event.target);
      if (target && opensOnPress(target)) return;
      suppressed = hovered;
      hide();
    };
    const onClick = (event: MouseEvent) => {
      const target = hintTargetOf(event.target);
      if (!target || !opensOnPress(target)) return;
      window.clearTimeout(timer);
      const current = shownRef.current;
      if (current?.target === target && current.focus) {
        suppressed = hovered;
        hide();
      } else show(target, "focus");
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !shownRef.current) return;
      const onScreen = shownRef.current.target.isConnected;
      suppressed = hovered;
      hide();
      if (!onScreen) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onScroll = (event: Event) => {
      const current = shownRef.current;
      const area = event.target;
      if (!current || !(area instanceof Node) || !area.contains(current.target)) return;
      const page = document.documentElement;
      const bounds =
        area instanceof Element && area !== page
          ? area.getBoundingClientRect()
          : { left: 0, top: 0, right: page.clientWidth, bottom: page.clientHeight };
      if (current.focus && inArea(current.target.getBoundingClientRect(), bounds)) {
        update({ ...current, hover: false });
      } else hide();
    };

    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    if (!shown || !bubble) return;
    // Measured at the window's edge: where it last stood could squeeze it.
    bubble.style.left = "0px";
    bubble.style.top = "0px";
    const { left, top } = appHintPlacement(
      shown.target.getBoundingClientRect(),
      bubble.offsetWidth,
      bubble.offsetHeight,
      document.documentElement.clientWidth,
      document.documentElement.clientHeight,
    );
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
  }, [shown]);

  const visible = shown?.target.isConnected ? shown.target : null;
  return (
    <span
      ref={bubbleRef}
      aria-hidden="true"
      hidden={!visible}
      data-testid="app-hint"
      className="pointer-events-none fixed z-(--z-toast) max-w-72 rounded bg-ink px-2 py-1 text-xs leading-snug text-surface shadow-md print:hidden"
    >
      {visible ? visible.dataset.help : null}
    </span>
  );
}
