"use client";

import { ChoiceSetting } from "@/components/ui/form/choice-setting";
import { settings as settingsMessages } from "@/lib/messages/admin";
import { setDueSoonDaysAction } from "../actions";
import { DUE_SOON_DAY_OPTIONS } from "../schemas/todo-item";

export function DueSoonSetting({ dueSoonDays }: { dueSoonDays: number }) {
  return (
    <ChoiceSetting
      testId="due-soon-setting"
      label={settingsMessages.todos.dueSoon}
      name="dueSoonDays"
      value={dueSoonDays}
      options={DUE_SOON_DAY_OPTIONS}
      optionLabel={settingsMessages.todos.withinDays}
      save={(days) => setDueSoonDaysAction({ dueSoonDays: days })}
    />
  );
}
