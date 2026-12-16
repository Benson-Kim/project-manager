"use client";

import { useEffect, useState } from "react";
import { menuItemClass } from "@/components/ui/menu";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { listNonWorkingDaysAction } from "../actions/non-working-days";
import { monthGrid } from "../calendar";
import type { NonWorkingDay } from "../schemas/non-working-day";
import { NonWorkingDaysDialog } from "./non-working-days-dialog";

const N = todoItemsMessages.nonWorkingDays;

/**
 * The one way in to marking vacation, days off and statutory holidays. Any view that shows dates
 * offers it with a single line: a view already holding the month's marks hands them over, and one
 * that does not leaves `days` out, so this reads them itself when the dialog opens.
 */
export function NonWorkingDaysButton({
  month,
  canSetHoliday,
  days,
  className,
  testId,
  asMenuItem = false,
}: {
  /** "YYYY-MM": the month the dialog opens on. */
  month: string;
  canSetHoliday: boolean;
  /** The marks the view already holds; left out, the dialog reads the month's own. */
  days?: readonly NonWorkingDay[];
  className?: string;
  testId: string;
  /** Opened from a ⋯ menu (Menu keeps its panel mounted, so the dialog outlives the menu). */
  asMenuItem?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<readonly NonWorkingDay[]>([]);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    if (!open || days !== undefined) return;
    let live = true;
    const { from, to } = monthGrid(month).window;
    void listNonWorkingDaysAction({ from, to })
      .then((result) => {
        if (live && result.ok) setRead(result.data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, days, month, changes]);

  return (
    <>
      <button
        type="button"
        role={asMenuItem ? "menuitem" : undefined}
        tabIndex={asMenuItem ? -1 : undefined}
        data-testid={testId}
        className={asMenuItem ? menuItemClass : className}
        onClick={() => setOpen(true)}
      >
        {N.open}
      </button>
      <NonWorkingDaysDialog
        open={open}
        onOpenChange={setOpen}
        month={month}
        canSetHoliday={canSetHoliday}
        days={days ?? read}
        onChanged={() => setChanges((count) => count + 1)}
      />
    </>
  );
}
