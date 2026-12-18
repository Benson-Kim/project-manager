"use client";

import { useEffect, useId, useRef, useState } from "react";
import { buttonClass } from "@/components/ui/button-styles";
import { Input, Select } from "@/components/ui/form/inputs";
import { usePopoverPlacement } from "@/components/ui/popover-placement";
import { localWallClock } from "@/lib/local-time";
import { actions as actionsMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import {
  customSnoozeMinutes,
  SNOOZE_UNITS,
  snoozeLabel,
  snoozeTargets,
  type SnoozeUnit,
} from "../reminder-draft";
import { compactLabel } from "./compact-label";
import { newButtonClass } from "./todo-calendar";

const T = todoItemsMessages.triage;

const choiceClass =
  "h-control rounded-md border border-line px-2.5 text-left text-xs font-medium text-ink transition-colors duration-(--duration-fast) hover:border-accent hover:bg-accent-soft disabled:opacity-50";
/** The custom row: field, unit and Set on one 32 px line, the toolbar's scale. */
const customField = "h-control px-2.5 text-xs";

/**
 * One Snooze button on an alert row; its panel opens right under it: the alert's own quick
 * snoozes, tomorrow 9am and next Monday in a two-column grid, then a custom length. Fixed to the
 * window, so the alert list's scrolling never cuts it off.
 */
export function SnoozePopover({
  quick,
  pending,
  onSnooze,
}: {
  /** The alert's quick snoozes, in minutes (its "15,60"). */
  quick: readonly number[];
  pending: boolean;
  onSnooze: (minutes: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("2.5");
  const [unit, setUnit] = useState<SnoozeUnit>("hours");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  usePopoverPlacement(triggerRef, panelRef, open, { align: "end" });

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("button[data-snooze]")?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const pick = (minutes: number) => {
    setOpen(false);
    onSnooze(minutes);
  };
  const custom = customSnoozeMinutes(amount, unit);

  const choices = (): { label: string; minutes: number; key: string }[] => {
    const at = snoozeTargets(localWallClock());
    return [
      ...quick.map((m) => ({ label: snoozeLabel(m), minutes: m, key: String(m) })),
      { label: T.tomorrow, minutes: at.tomorrow, key: "tomorrow" },
      { label: T.nextMonday, minutes: at.nextMonday, key: "next-monday" },
    ];
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="triage-snooze"
        disabled={pending}
        onClick={() => setOpen((v) => !v)}
        className={buttonClass("secondary", "mini")}
      >
        {T.snooze}
      </button>
      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-labelledby={titleId}
          data-testid="snooze-popover"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
          }}
          className="fixed z-(--z-dropdown) w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-line bg-surface p-pad text-xs shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <h3 id={titleId} className="text-xs font-semibold text-ink">
              {T.snoozeTitle}
            </h3>
            <button
              type="button"
              aria-label={actionsMessages.close}
              onClick={close}
              className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken hover:text-ink"
            >
              <svg
                viewBox="0 0 12 12"
                className="size-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M3 3l6 6M9 3l-6 6" />
              </svg>
            </button>
          </div>
          <div className="mb-2.5 grid grid-cols-2 gap-1.5">
            {choices().map((choice) => (
              <button
                key={choice.key}
                type="button"
                data-snooze={choice.key}
                data-testid={`snooze-${choice.key}`}
                disabled={pending}
                onClick={() => pick(choice.minutes)}
                className={choiceClass}
              >
                {choice.label}
              </button>
            ))}
          </div>
          <form
            className="space-y-2 border-t border-line pt-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (custom !== null) pick(custom);
            }}
          >
            <p className={compactLabel}>{T.custom}</p>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                step="0.5"
                min="0.5"
                aria-label={T.customAmount}
                aria-invalid={custom === null}
                data-testid="snooze-custom-amount"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className={`${customField} w-20 tabular-nums`}
              />
              <Select
                aria-label={T.customUnit}
                data-testid="snooze-custom-unit"
                value={unit}
                onChange={(event) => setUnit(event.target.value as SnoozeUnit)}
                className={`${customField} w-auto min-w-0 flex-1`}
              >
                {SNOOZE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {T.units[u]}
                  </option>
                ))}
              </Select>
              <button
                type="submit"
                data-testid="snooze-custom-set"
                disabled={pending || custom === null}
                className={`${newButtonClass} disabled:opacity-50`}
              >
                {T.set}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
