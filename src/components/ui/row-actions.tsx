"use client";

import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { buttonClass, type ButtonVariant } from "./button-styles";
import { fitActions, focusAfterFit } from "./row-actions-fit";
import { MenuButton, MenuLink, MoreMenu } from "./menu";

export interface RowAction {
  id: string;
  /** The words on the button and in ⋮, e.g. "Rename". */
  label: string;
  /** All of it, for a screen reader and the pointer's hint, e.g. "Rename whiteboard Site plan". */
  name?: string;
  icon?: React.ReactNode;
  /** In the row only the icon shows; in ⋮ the label does. */
  iconOnly?: boolean;
  run?: () => void;
  href?: string;
  /** `href` is a file to save rather than a page to open. */
  download?: boolean;
  tone?: "default" | "primary" | "danger";
  disabled?: boolean;
  /** A switch that is on or off, e.g. Full screen: the row's button says so (aria-pressed). */
  pressed?: boolean;
  testId?: string;
  /** Not offered: no right to it, or nothing to do it to. */
  hidden?: boolean;
}

type Look = "bar" | "row" | "plain";

interface RowActionsProps {
  /** In the order they matter: New first, Delete last. The last go into ⋮ first. */
  actions: readonly RowAction[];
  /** "row" for the small buttons inside a list's row; "plain" for the same without outlines. */
  look?: Look;
  moreLabel?: string;
  testId?: string;
  /** How the row takes room among its neighbours, e.g. `grow basis-40` where the bar wraps. */
  className?: string;
}

/**
 * A row's actions as buttons, with the ones that do not fit in one ⋮ at its end (ADR-0097). It
 * measures its own room, since the same bar is wide on one page and narrow on another. Its width
 * never depends on what it shows, so moving an action does not move anything else.
 */
export function RowActions({ actions, ...props }: RowActionsProps) {
  const shown = actions.filter((action) => !action.hidden);
  return shown.length > 0 ? <FittedRow actions={shown} {...props} /> : null;
}

function FittedRow({
  actions,
  look = "bar",
  moreLabel,
  testId,
  className = "shrink-9999",
}: RowActionsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<number | "more" | null>(null);
  // Null until measured: the server cannot know the width, so the row clips what does not fit.
  const [fit, setFit] = useState<number | null>(null);
  const fitRef = useRef<number | null>(null);
  const total = actions.length;
  const count = fit === null ? total : Math.min(fit, total);
  const small = look !== "bar";
  const gap = small ? "gap-1" : "gap-2";

  useLayoutEffect(() => {
    const root = rootRef.current!;
    const sizer = sizerRef.current!;
    const measure = () => {
      const room = root.getBoundingClientRect().width;
      // Inside something hidden: measured when it is shown.
      if (room === 0) return false;
      const widths = Array.from(sizer.children, (each) => each.getBoundingClientRect().width);
      const more = widths.pop() ?? 0;
      const next = fitActions(widths, {
        more,
        gap: Number.parseFloat(getComputedStyle(sizer).columnGap) || 0,
        room,
      });
      if (next === fitRef.current) return false;
      const buttons = Array.from(rowRef.current!.children);
      const at = buttons.findIndex((each) => each.contains(document.activeElement));
      const before = Math.min(fitRef.current ?? total, total);
      focusRef.current = focusAfterFit(at < 0 ? null : at >= before ? "more" : at, {
        before,
        after: next,
        total,
      });
      fitRef.current = next;
      return true;
    };
    if (measure()) setFit(fitRef.current);
    // Drawn in the same frame, so a window being resized never shows a cut button.
    const observer = new ResizeObserver(() => {
      if (measure()) flushSync(() => setFit(fitRef.current));
    });
    observer.observe(root);
    observer.observe(sizer);
    return () => observer.disconnect();
  }, [total]);

  useLayoutEffect(() => {
    const target = focusRef.current;
    focusRef.current = null;
    if (target === null) return;
    const row = rowRef.current!;
    if (target === "more") row.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
    else (row.children[target] as HTMLElement | undefined)?.focus();
  }, [fit]);

  const moved = actions.slice(count);
  return (
    <div
      ref={rootRef}
      data-row-actions={fit === null ? "unmeasured" : "fitted"}
      className={`grid grid-cols-[minmax(0,1fr)] print:hidden ${
        small ? "min-w-mini" : "min-w-control"
      } ${className}`}
    >
      {/* Every button at its full width, unseen: what the row measures itself against. The words
          are drawn by CSS, so nothing finds them twice. */}
      <div className="invisible h-0 overflow-hidden" aria-hidden="true">
        <div ref={sizerRef} className={`relative flex w-max ${gap}`}>
          {actions.map((action) => (
            <span
              key={action.id}
              data-label={action.iconOnly ? undefined : action.label}
              className={`${actionClass(action, look)} shrink-0 ${
                action.iconOnly ? "" : "after:content-[attr(data-label)]"
              }`}
            >
              {action.icon}
            </span>
          ))}
          <span className={`absolute ${small ? "size-mini" : "size-control"}`} />
        </div>
      </div>
      <div
        ref={rowRef}
        className={`flex items-center ${gap} ${
          fit !== null
            ? ""
            : small
              ? "h-mini flex-wrap overflow-hidden"
              : "h-control flex-wrap overflow-hidden"
        }`}
      >
        {actions.slice(0, count).map((action) => (
          <ActionInRow key={action.id} action={action} look={look} />
        ))}
        {moved.length > 0 ? (
          <MoreMenu
            label={moreLabel}
            look={small ? "row" : "bar"}
            testId={testId ? `${testId}-more` : undefined}
          >
            {moved.map((action) =>
              action.href ? (
                <MenuLink
                  key={action.id}
                  href={action.href}
                  download={action.download}
                  name={action.name}
                  icon={action.icon}
                  testId={action.testId}
                >
                  {action.label}
                </MenuLink>
              ) : (
                <MenuButton
                  key={action.id}
                  onClick={action.run}
                  name={action.name}
                  icon={action.icon}
                  disabled={action.disabled}
                  tone={action.tone === "danger" ? "danger" : "default"}
                  testId={action.testId}
                >
                  {action.label}
                </MenuButton>
              ),
            )}
          </MoreMenu>
        ) : null}
      </div>
    </div>
  );
}

function actionClass(action: RowAction, look: Look): string {
  // Icons alone are never outlined: a row of boxes is harder to read than a row of icons.
  const bare = look === "plain" || action.iconOnly === true;
  const variant: ButtonVariant =
    action.tone === "primary"
      ? "primary"
      : action.tone === "danger"
        ? bare
          ? "ghost-danger"
          : "danger"
        : bare
          ? "ghost"
          : "secondary";
  return buttonClass(variant, look === "bar" ? "default" : "mini");
}

function ActionInRow({ action, look }: { action: RowAction; look: Look }) {
  const full = action.name ?? (action.iconOnly ? action.label : undefined);
  const shared = {
    "aria-label": full,
    title: full,
    "data-testid": action.testId,
    className: `${actionClass(action, look)} shrink-0`,
  };
  const content = (
    <>
      {action.icon}
      {action.iconOnly ? null : action.label}
    </>
  );
  if (!action.href) {
    return (
      <button
        type="button"
        onClick={action.run}
        disabled={action.disabled}
        aria-pressed={action.pressed}
        {...shared}
      >
        {content}
      </button>
    );
  }
  return action.download ? (
    <a href={action.href} download {...shared}>
      {content}
    </a>
  ) : (
    <Link href={action.href} {...shared}>
      {content}
    </Link>
  );
}
