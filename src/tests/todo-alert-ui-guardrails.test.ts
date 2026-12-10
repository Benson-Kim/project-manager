import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function source(path: string): string {
  return readFileSync(path, "utf8");
}

describe("todo alert UI review guardrails", () => {
  it("passes alert permissions independently of to-do edit permission", () => {
    const sheet = source("src/modules/todo-items/components/todo-item-sheet.tsx");
    const globalPage = source("src/app/(app)/todo/todo-screen.tsx");
    const projectPage = source("src/app/(app)/projects/[id]/todos/project-todos-screen.tsx");

    expect(sheet).toContain("const canSaveAlert = todoAlert ? canUpdateAlert : canCreateAlert");
    expect(sheet).not.toContain("{todoItem && canEdit ? (");

    for (const page of [globalPage, projectPage]) {
      expect(page).toContain('allows("todo-alerts:create")');
      expect(page).toContain('allows("todo-alerts:update")');
      expect(page).toContain("canCreateAlert={canCreateAlert}");
      expect(page).toContain("canUpdateAlert={canUpdateAlert}");
    }
  });

  it("guards every form against accidental close and confirms alert removal", () => {
    const sheet = source("src/modules/todo-items/components/todo-item-sheet.tsx");

    expect(sheet).toContain("useUnsavedChangesGuard(itemDirty || alertDirty || repeatDirty)");
    expect(sheet).toContain("onChange={canEdit ? markItemFormDirty : undefined}");
    expect(sheet).toContain("onChange={markAlertFormDirty}");
    expect(sheet).toContain("onDirtyChange={onRepeatDirtyChange}");
    expect(sheet).toContain("if (!next) requestClose()");
    expect(sheet).toContain("open={confirmRemoveAlert}");
  });

  it("preserves a null project id for unscoped global items", () => {
    const globalPage = source("src/app/(app)/todo/todo-screen.tsx");
    const sheet = source("src/modules/todo-items/components/todo-item-sheet.tsx");

    expect(globalPage).toContain("projectId={selected?.ProjectId ?? null}");
    expect(sheet).toContain('value={todoItem?.ProjectId ?? projectId ?? ""}');
  });

  it("keeps both reorder controls at the minimum touch-target size", () => {
    const view = source("src/modules/todo-items/components/todo-view.tsx");
    expect(view.match(/className="flex size-11 /g)).toHaveLength(2);
  });

  it("places the prototype Details, Reminder, and Recurrence tabs inside the right-side drawer", () => {
    const sheet = source("src/modules/todo-items/components/todo-item-sheet.tsx");
    const dialog = source("src/components/ui/dialog.tsx");
    expect(sheet).toContain('data-testid="todo-drawer-tabs"');
    expect(sheet).toContain("todo-drawer-tab-${value}");
    expect(sheet).toContain("details");
    expect(sheet).toContain("reminder");
    expect(sheet).toContain("recurrence");
    expect(sheet).toContain('hidden={todoItem !== null && drawerTab !== "details"}');
    expect(sheet).toContain(
      'title={todoItem ? (todoItem.TodoItem ?? messages.app.untitled) : "New To-do Item"}',
    );
    expect(sheet).toContain('data-testid="todo-inspector-footer"');
    expect(dialog).toContain("md:w-1/3");
    expect(dialog).toContain("inspector");
  });

  it("renders every prototype Details field and control", () => {
    const sheet = source("src/modules/todo-items/components/todo-item-sheet.tsx");
    for (const detail of [
      'name="todoItem"',
      'name="projectId"',
      'name="todoType"',
      'name="status"',
      'name="priority"',
      'name="startDate"',
      'name="dueDate"',
      'name="assignee"',
      'name="effortHours"',
      'name="predecessorTodoItemId"',
      'name="autoShiftOnSlip"',
      'name="notes"',
    ]) {
      expect(sheet).toContain(detail);
    }
    expect(sheet).toContain("messages.todoItems.effort");
    expect(sheet).toContain("messages.todoItems.predecessor");
    expect(sheet).toContain("messages.todoItems.autoShift");
  });

  it("renders the prototype Reminder controls", () => {
    const sheet = source("src/modules/todo-items/components/todo-item-sheet.tsx");
    for (const element of [
      "RT.enable",
      "RT.presets",
      "RT.offset",
      "RT.specific",
      "RT.channels",
      "RT.snoozeChips",
      'data-testid="dismiss-alert"',
      'data-testid="todo-alert-remove"',
      'name="repeatUnit"',
      'name="maxSnoozeCount"',
    ]) {
      expect(sheet).toContain(element);
    }
  });

  it("renders the prototype Recurrence preset and live-summary controls", () => {
    const recurrence = source("src/modules/todo-items/components/todo-recurrence-section.tsx");
    for (const element of ["R.presetLabel", "PRESETS.map", "summaryOf(rule)", "R.nextFour"]) {
      expect(recurrence).toContain(element);
    }
  });

  it("renders the prototype Year and metadata controls", () => {
    const recurrence = source("src/modules/todo-items/components/todo-recurrence-section.tsx");
    for (const element of [
      "R.months.map",
      'name="repeatRuleYearDay"',
      "R.basis",
      "R.weekend",
      "R.weekendAllow",
    ]) {
      expect(recurrence).toContain(element);
    }
  });
});
