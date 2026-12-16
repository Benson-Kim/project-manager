"use client";

import { PersonPicker } from "@/modules/people/components/person-picker";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { CalendarAddIcon } from "@/components/ui/action-icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { DatePicker, Input, Select, Switch } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { Combobox } from "@/components/ui/form/combobox";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { useToast } from "@/components/ui/toast";
import { toDateInput } from "@/lib/format";
import { localWallClock } from "@/lib/local-time";
import { messages } from "@/lib/messages";
import {
  createTodoItemAction,
  createTodoAlertAction,
  deleteTodoAlertAction,
  deleteTodoItemAction,
  dismissTodoAlertAction,
  snoozeTodoAlertAction,
  updateTodoAlertAction,
  updateTodoItemAction,
} from "../actions";
import { isClosedStatus, type TodoItemRow } from "../schemas/todo-item";
import type { TodoAlertRow } from "../schemas/todo-alert";
import {
  todoItemFormSchema,
  todoItemFormValues,
  updateTodoItemFormSchema,
} from "../schemas/todo-item-form";
import { todoAlertFormSchema, updateTodoAlertFormSchema } from "../schemas/todo-alert-form";
import {
  LEAD_UNITS,
  reminderAt,
  snoozeLabel,
  snoozeLabels,
  snoozeMinutesOf,
  snoozeStored,
  type LeadUnit,
} from "../reminder-draft";
import type { TodoRecurrence } from "../schemas/todo-recurrence";
import { TodoRecurrenceSection } from "./todo-recurrence-section";
import type { DailyActivityOption } from "../repository/daily-activity-options";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { usePageHistory } from "@/components/undo/page-history";
import { TODO_MODULE_KEY } from "../schemas/todo-item";
import { sheetUndo } from "@/lib/undo/steps";
import { compactLabel } from "./compact-label";
import { occupiedDay, TimeOffBadge } from "./time-off";
import { notifySaved } from "@/lib/cross-window";

const RT = messages.todoItems.reminderTab;

/**
 * To-do item detail/edit sheet: URL-synced via
 * ?id= (numeric id or "new"); closing clears the param. The optional alert
 * section (1:1 TodoAlert) is collapsed by default and submitted as a separate
 * server action after the item itself saves. Project scope travels as a hidden
 * field.
 */
export function TodoItemSheet({
  todoItem,
  todoAlert,
  todoRecurrence,
  isNew,
  projectId,
  dailyActivityOptions,
  canEdit,
  canDelete,
  canCreateAlert,
  canUpdateAlert,
  canDeleteAlert,
  projectOptions = [],
  newDay = null,
  alertDay = null,
}: {
  todoItem: TodoItemRow | null;
  todoAlert: TodoAlertRow | null;
  /** How the to-do repeats; null when it does not. The Repeat section reads it. */
  todoRecurrence: TodoRecurrence | null;
  isNew: boolean;
  projectId: number | null;
  dailyActivityOptions: DailyActivityOption[];
  canEdit: boolean;
  canDelete: boolean;
  /** A new to-do opened from a calendar day starts and is due on that day ("YYYY-MM-DD"). */
  newDay?: string | null;
  /** Opened from a calendar entry's alert button: the alert form opens, on that day if unset. */
  alertDay?: string | null;
  canCreateAlert: boolean;
  canUpdateAlert: boolean;
  canDeleteAlert: boolean;
  projectOptions?: readonly { id: number; name: string }[];
}) {
  const router = useRouter();
  const { update } = useListUrlState();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const pageHistory = usePageHistory();
  const schema = todoItem ? updateTodoItemFormSchema : todoItemFormSchema;
  const alertSchema = todoAlert ? updateTodoAlertFormSchema : todoAlertFormSchema;
  const form = useZodForm(schema);
  const alertForm = useZodForm(alertSchema);
  const [itemPending, startItemTransition] = useTransition();
  const [alertPending, startAlertTransition] = useTransition();
  const [snoozePending, startSnoozeTransition] = useTransition();
  const [itemSummary, setItemSummary] = useState<string | null>(null);
  const [alertSummary, setAlertSummary] = useState<string | null>(null);
  const [itemConflict, setItemConflict] = useState(false);
  /** The to-do just downloaded to a calendar: its link goes before the server says so. */
  const [addedToCalendar, setAddedToCalendar] = useState<number | null>(null);
  const [alertConflict, setAlertConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRemoveAlert, setConfirmRemoveAlert] = useState(false);
  type DrawerTab = "details" | "reminder" | "recurrence";
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(alertDay ? "reminder" : "details");
  const alertSectionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (alertDay && todoItem) alertSectionRef.current?.scrollIntoView({ block: "nearest" });
  }, [alertDay, todoItem]);
  const [itemDirty, setItemDirty] = useState(false);
  const [alertDirty, setAlertDirty] = useState(false);
  const [repeatDirty, setRepeatDirty] = useState(false);

  // Details state follows the saved row: reset while rendering when another to-do (or a newer
  // save of this one) arrives, rather than in an effect.
  const effortOf = (row: TodoItemRow | null) =>
    row?.EffortHours == null ? "" : String(row.EffortHours);
  const projectOf = (row: TodoItemRow | null) =>
    row?.ProjectId ? String(row.ProjectId) : projectId ? String(projectId) : "";
  const activityOf = (row: TodoItemRow | null) =>
    row?.DailyActivityId ? String(row.DailyActivityId) : "";
  const [effortHours, setEffortHours] = useState(effortOf(todoItem));
  const [selectedProjectId, setSelectedProjectId] = useState(projectOf(todoItem));
  const [linkedActivityId, setLinkedActivityId] = useState(activityOf(todoItem));
  const [shownItemRowVer, setShownItemRowVer] = useState(todoItem?.RowVer ?? 0);
  const [itemFormSeq, setItemFormSeq] = useState(0);
  const itemKey = `${todoItem?.TodoItemId}|${todoItem?.RowVer}|${projectId}`;
  const [shownItemKey, setShownItemKey] = useState(itemKey);
  if (itemKey !== shownItemKey) {
    const switchedItem = todoItem?.TodoItemId !== Number(shownItemKey.split("|")[0]);
    if (switchedItem) setDrawerTab(alertDay ? "reminder" : "details");
    setShownItemKey(itemKey);
    if (switchedItem || !itemDirty) {
      setShownItemRowVer(todoItem?.RowVer ?? 0);
      setEffortHours(effortOf(todoItem));
      setSelectedProjectId(projectOf(todoItem));
      setLinkedActivityId(activityOf(todoItem));
      setItemConflict(false);
      setItemSummary(null);
      form.reset();
      setItemFormSeq((seq) => seq + 1);
      if (switchedItem) setItemDirty(false);
    }
  }

  // Reminder state follows the saved alert the same way.
  // Opened from a calendar entry's bell (?alert=day): the reminder starts on, on that day.
  const [reminderEnabled, setReminderEnabled] = useState(
    todoAlert ? !todoAlert.IsDismissed : alertDay !== null,
  );
  const [reminderMode, setReminderMode] = useState<"offset" | "specific">(
    todoAlert?.AlertDay || alertDay ? "specific" : "offset",
  );
  const [leadValue, setLeadValue] = useState("24");
  const [leadUnit, setLeadUnit] = useState<LeadUnit>("hours");
  const [reminderDate, setReminderDate] = useState(
    todoAlert?.AlertDay ? toDateInput(todoAlert.AlertDay) : (alertDay ?? ""),
  );
  const [reminderTime, setReminderTime] = useState(todoAlert?.AlertTime?.slice(0, 5) ?? "09:00");
  const [snoozePresets, setSnoozePresets] = useState(() =>
    snoozeLabels(todoAlert?.SnoozeOptions ?? "5,10,15"),
  );
  const [newSnoozeInput, setNewSnoozeInput] = useState("");
  const [snoozeInputError, setSnoozeInputError] = useState<string | null>(null);
  const [shownAlertRowVer, setShownAlertRowVer] = useState(todoAlert?.RowVer ?? 0);
  const [alertFormSeq, setAlertFormSeq] = useState(0);
  const alertKey = `${todoItem?.TodoItemId}|${todoAlert?.TodoAlertId}|${todoAlert?.RowVer}`;
  const [shownAlertKey, setShownAlertKey] = useState(alertKey);
  if (alertKey !== shownAlertKey) {
    const switchedItem = todoItem?.TodoItemId !== Number(shownAlertKey.split("|")[0]);
    setShownAlertKey(alertKey);
    if (switchedItem || !alertDirty) {
      setShownAlertRowVer(todoAlert?.RowVer ?? 0);
      setReminderEnabled(todoAlert ? !todoAlert.IsDismissed : alertDay !== null);
      setReminderMode(todoAlert?.AlertDay || alertDay ? "specific" : "offset");
      setReminderDate(todoAlert?.AlertDay ? toDateInput(todoAlert.AlertDay) : (alertDay ?? ""));
      setReminderTime(todoAlert?.AlertTime?.slice(0, 5) ?? "09:00");
      setSnoozePresets(snoozeLabels(todoAlert?.SnoozeOptions ?? "5,10,15"));
      setAlertConflict(false);
      setAlertSummary(null);
      alertForm.reset();
      setAlertFormSeq((seq) => seq + 1);
      if (switchedItem) setAlertDirty(false);
    }
  }
  const [alertAsked, setAlertAsked] = useState(alertDay);
  if (alertDay !== alertAsked) {
    setAlertAsked(alertDay);
    if (alertDay !== null) {
      setDrawerTab("reminder");
      setReminderEnabled(true);
      if (!todoAlert?.AlertDay) {
        setReminderMode("specific");
        setReminderDate(alertDay);
      }
    }
  }
  // A lead offset is worked out from the due day each render; the exact date and time are typed.
  const offsetAt =
    reminderMode === "offset" && todoItem
      ? reminderAt(toDateInput(todoItem.DueDate), Number(leadValue) || 0, leadUnit)
      : null;
  const reminderDay = offsetAt?.day ?? reminderDate;
  const reminderClock = offsetAt?.time ?? reminderTime;
  /** To the exact date and time, starting from where the offset put it. */
  const switchToSpecific = () => {
    setReminderDate(reminderDay);
    setReminderTime(reminderClock);
    setReminderMode("specific");
  };
  const [showUnsaved, setShowUnsaved] = useState(false);
  const itemDirtyRef = useRef(false);
  const alertDirtyRef = useRef(false);
  const repeatDirtyRef = useRef(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markDirty, markClean } = useUnsavedChangesGuard(itemDirty || alertDirty || repeatDirty);

  const open = isNew || todoItem !== null;
  const activityOptions = dailyActivityOptions.map((a) => ({
    value: String(a.DailyActivityId),
    label: a.Label,
  }));
  const canSaveAlert = todoAlert ? canUpdateAlert : canCreateAlert;
  const showAlertSection =
    todoItem !== null && (canSaveAlert || (todoAlert !== null && canDeleteAlert));
  const canSnooze =
    todoAlert !== null &&
    (todoAlert.MaxSnoozeCount === null || (todoAlert.SnoozeCount ?? 0) < todoAlert.MaxSnoozeCount);

  const resetDirty = () => {
    itemDirtyRef.current = false;
    alertDirtyRef.current = false;
    repeatDirtyRef.current = false;
    setItemDirty(false);
    setAlertDirty(false);
    setRepeatDirty(false);
    markClean();
  };

  const close = () => {
    pendingNavRef.current = null;
    resetDirty();
    setShowUnsaved(false);
    update({ id: null, day: null, alert: null });
  };

  const markItemFormDirty = () => {
    itemDirtyRef.current = true;
    setItemDirty(true);
    markDirty();
  };

  const markAlertFormDirty = () => {
    alertDirtyRef.current = true;
    setAlertDirty(true);
    markDirty();
  };

  const clearAlertDirty = () => {
    alertDirtyRef.current = false;
    setAlertDirty(false);
    if (!itemDirtyRef.current && !repeatDirtyRef.current) markClean();
  };

  const onRepeatDirtyChange = (dirty: boolean) => {
    repeatDirtyRef.current = dirty;
    setRepeatDirty(dirty);
    if (dirty) markDirty();
    else if (!itemDirtyRef.current && !alertDirtyRef.current) markClean();
  };

  useEffect(() => {
    function handleBeforeNavigate(event: Event) {
      if (!itemDirtyRef.current && !alertDirtyRef.current && !repeatDirtyRef.current) return;
      event.preventDefault();
      pendingNavRef.current = (event as CustomEvent<{ resume: () => void }>).detail.resume;
      setShowUnsaved(true);
    }

    window.addEventListener("before-navigate", handleBeforeNavigate);
    return () => window.removeEventListener("before-navigate", handleBeforeNavigate);
  }, []);

  const requestClose = () => {
    if (itemDirtyRef.current || alertDirtyRef.current || repeatDirtyRef.current) {
      pendingNavRef.current = null;
      setShowUnsaved(true);
    } else {
      close();
    }
  };

  const discardAndNavigate = () => {
    const resume = pendingNavRef.current;
    pendingNavRef.current = null;
    resetDirty();
    setShowUnsaved(false);
    if (resume) {
      resume();
    } else {
      update({ id: null, day: null, alert: null });
    }
  };

  const onUnsavedOpenChange = (next: boolean) => {
    setShowUnsaved(next);
    if (!next) pendingNavRef.current = null;
  };

  /** The save as a page step (ADR-0063): an edit goes back field by field, a new to-do is deleted. */
  const recordSave = (saved: TodoItemRow, formData: FormData) => {
    const step = sheetUndo<TodoItemRow>({
      moduleKey: TODO_MODULE_KEY,
      idOf: (row) => row.TodoItemId,
      nameOf: (row) => row.TodoItem,
      before: todoItem,
      toFormValues: todoItemFormValues,
      update: updateTodoItemAction,
      create: createTodoItemAction,
      remove: (row) => deleteTodoItemAction({ todoItemId: row.TodoItemId, rowVer: row.RowVer }),
    })(saved, formData, pageHistory.book);
    if (step) pageHistory.record(step);
  };

  const clearItemDirty = () => {
    itemDirtyRef.current = false;
    setItemDirty(false);
    if (!alertDirtyRef.current && !repeatDirtyRef.current) markClean();
  };

  const reloadFromServer = () => {
    router.refresh();
  };

  const reloadItem = () => {
    clearItemDirty();
    setItemConflict(false);
    setItemSummary(null);
    form.reset();
    setShownItemRowVer(todoItem?.RowVer ?? 0);
    setEffortHours(effortOf(todoItem));
    setSelectedProjectId(projectOf(todoItem));
    setLinkedActivityId(activityOf(todoItem));
    setItemFormSeq((seq) => seq + 1);
    reloadFromServer();
  };

  const reloadAlert = () => {
    clearAlertDirty();
    setAlertConflict(false);
    setAlertSummary(null);
    alertForm.reset();
    setShownAlertRowVer(todoAlert?.RowVer ?? 0);
    setReminderEnabled(todoAlert ? !todoAlert.IsDismissed : alertDay !== null);
    setReminderMode(todoAlert?.AlertDay || alertDay ? "specific" : "offset");
    setReminderDate(todoAlert?.AlertDay ? toDateInput(todoAlert.AlertDay) : (alertDay ?? ""));
    setReminderTime(todoAlert?.AlertTime?.slice(0, 5) ?? "09:00");
    setSnoozePresets(snoozeLabels(todoAlert?.SnoozeOptions ?? "5,10,15"));
    setAlertFormSeq((seq) => seq + 1);
    reloadFromServer();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!form.validate(formElement)) {
      setItemSummary(messages.errors.VALIDATION);
      return;
    }
    setItemSummary(null);
    setItemConflict(false);
    const formData = new FormData(formElement);
    formData.set("localNow", localWallClock());
    startItemTransition(async () => {
      try {
        const result = todoItem
          ? await updateTodoItemAction(formData)
          : await createTodoItemAction(formData);
        if (result.ok) {
          recordSave(result.data, formData);
          toast({
            variant: "success",
            title: todoItem ? messages.feedback.saved : messages.feedback.created,
          });
          announce(todoItem ? messages.feedback.saved : messages.feedback.created);
          close();
          router.refresh();
          notifySaved();
        } else {
          form.applyResult(result);
          setItemSummary(result.error.message);
          if (result.error.code === "CONFLICT") setItemConflict(true);
        }
      } catch {
        setItemSummary(messages.errors.INTERNAL);
      }
    });
  };

  const onAlertSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!todoItem) return;
    const formElement = event.currentTarget;
    if (!alertForm.validate(formElement)) {
      setAlertSummary(messages.errors.VALIDATION);
      return;
    }
    setAlertSummary(null);
    setAlertConflict(false);
    const formData = new FormData(formElement);
    startAlertTransition(async () => {
      try {
        const result = todoAlert
          ? await updateTodoAlertAction(formData)
          : await createTodoAlertAction(formData);
        if (result.ok) {
          clearAlertDirty();
          toast({ variant: "success", title: messages.feedback.saved });
          announce(messages.feedback.saved);
          router.refresh();
          notifySaved();
        } else {
          alertForm.applyResult(result);
          setAlertSummary(result.error.message);
          if (result.error.code === "CONFLICT") setAlertConflict(true);
        }
      } catch {
        setAlertSummary(messages.errors.INTERNAL);
      }
    });
  };

  const onRemoveAlert = () => {
    if (!todoAlert) return;
    startAlertTransition(async () => {
      try {
        const result = await deleteTodoAlertAction({
          todoAlertId: todoAlert.TodoAlertId,
          rowVer: shownAlertRowVer,
        });
        setConfirmRemoveAlert(false);
        if (result.ok) {
          clearAlertDirty();
          toast({ variant: "success", title: messages.feedback.deleted });
          announce(messages.feedback.deleted);
          router.refresh();
          notifySaved();
        } else {
          setAlertSummary(result.error.message);
          if (result.error.code === "CONFLICT") setAlertConflict(true);
        }
      } catch {
        setConfirmRemoveAlert(false);
        setAlertSummary(messages.errors.INTERNAL);
      }
    });
  };

  const onSnooze = (minutes: number) => {
    if (!todoAlert) return;
    startSnoozeTransition(async () => {
      try {
        const result = await snoozeTodoAlertAction({
          todoAlertId: todoAlert.TodoAlertId,
          snoozeMinutes: minutes,
          rowVer: shownAlertRowVer,
          localNow: localWallClock(),
        });
        if (result.ok) {
          toast({ variant: "success", title: messages.todoItems.snoozed });
          announce(messages.todoItems.snoozed);
          router.refresh();
          notifySaved();
        } else {
          setAlertSummary(result.error.message);
        }
      } catch {
        setAlertSummary(messages.errors.INTERNAL);
      }
    });
  };

  const onDismiss = () => {
    if (!todoAlert) return;
    startSnoozeTransition(async () => {
      try {
        const result = await dismissTodoAlertAction({
          todoAlertId: todoAlert.TodoAlertId,
          rowVer: shownAlertRowVer,
        });
        if (result.ok) {
          toast({ variant: "success", title: messages.todoItems.dismissed });
          announce(messages.todoItems.dismissed);
          router.refresh();
          notifySaved();
        } else {
          setAlertSummary(result.error.message);
        }
      } catch {
        setAlertSummary(messages.errors.INTERNAL);
      }
    });
  };

  const onDelete = () => {
    if (!todoItem) return;
    startItemTransition(async () => {
      try {
        const result = await deleteTodoItemAction({
          todoItemId: todoItem.TodoItemId,
          rowVer: shownItemRowVer,
        });
        setConfirmDelete(false);
        if (result.ok) {
          toast({ variant: "success", title: messages.feedback.deleted });
          announce(messages.feedback.deleted);
          close();
          router.refresh();
          notifySaved();
        } else {
          setItemSummary(result.error.message);
          if (result.error.code === "CONFLICT") setItemConflict(true);
        }
      } catch {
        setConfirmDelete(false);
        setItemSummary(messages.errors.INTERNAL);
      }
    });
  };

  const applyOffsetPreset = (value: number, unit: LeadUnit) => {
    setReminderMode("offset");
    setLeadValue(String(value));
    setLeadUnit(unit);
    markAlertFormDirty();
  };
  /** The next Monday, Wednesday or Friday after today, on the user's own calendar. */
  const nextWeekday = (weekday: number) => {
    const date = new Date();
    const distance = (weekday - date.getDay() + 7) % 7 || 7;
    date.setDate(date.getDate() + distance);
    return localWallClock(date).slice(0, 10);
  };
  const addSnoozePreset = () => {
    const minutes = snoozeMinutesOf(newSnoozeInput);
    if (minutes === null) {
      setSnoozeInputError(messages.todoItems.snoozePresetInvalid);
      return;
    }
    const label = snoozeLabel(minutes);
    setSnoozeInputError(null);
    setNewSnoozeInput("");
    if (!snoozePresets.includes(label)) {
      setSnoozePresets((current) => [...current, label]);
      markAlertFormDirty();
    }
  };
  /** Off with no saved reminder: nothing to save. Off with one: Save dismisses it. */
  const reminderSavable = reminderEnabled || todoAlert !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        inspector
        title={todoItem ? (todoItem.TodoItem ?? messages.app.untitled) : "New To-do Item"}
      >
        {todoItem ? (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line pr-4">
            <div
              role="tablist"
              aria-label={messages.todoItems.drawerTabs}
              data-testid="todo-drawer-tabs"
              className="flex items-center gap-4 px-5 pt-2.5 text-xs font-medium"
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const values: DrawerTab[] = ["details", "reminder", "recurrence"];
                const index = values.indexOf(drawerTab);
                const offset = event.key === "ArrowRight" ? 1 : -1;
                const next = values[(index + offset + values.length) % values.length];
                setDrawerTab(next);
                requestAnimationFrame(() => {
                  document
                    .querySelector<HTMLButtonElement>(`[data-testid="todo-drawer-tab-${next}"]`)
                    ?.focus();
                });
              }}
            >
              {(
                [
                  ["details", messages.todoItems.detailsTab],
                  [
                    "reminder",
                    `${messages.todoItems.reminder}${todoAlert && !todoAlert.IsDismissed ? " • On" : ""}`,
                  ],
                  [
                    "recurrence",
                    `${messages.todoItems.repeat.section}${todoRecurrence ? " 🔁" : ""}`,
                  ],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === value}
                  tabIndex={drawerTab === value ? 0 : -1}
                  data-testid={`todo-drawer-tab-${value}`}
                  onClick={() => setDrawerTab(value)}
                  className={`border-b-2 pb-2.5 text-xs transition-colors ${
                    drawerTab === value
                      ? "border-accent font-semibold text-accent"
                      : "border-transparent text-ink-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {!isClosedStatus(todoItem.Status) &&
            (todoItem.DueDate || todoItem.StartDate) &&
            !todoItem.InMyCalendar &&
            addedToCalendar !== todoItem.TodoItemId ? (
              <a
                href={`/todo/export/ics?id=${todoItem.TodoItemId}`}
                download
                onClick={() => setAddedToCalendar(todoItem.TodoItemId)}
                data-testid="todo-add-to-calendar"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap text-ink-muted transition-colors hover:bg-hover hover:text-accent print:hidden"
              >
                <CalendarAddIcon />
                {messages.todoItems.addToCalendar}
              </a>
            ) : null}
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            {/* To-do item form */}
            <form
              key={`${todoItem?.TodoItemId ?? "new"}:${itemFormSeq}`}
              id="todo-item-form"
              noValidate
              onBlur={canEdit ? form.onBlur : undefined}
              onChange={canEdit ? markItemFormDirty : undefined}
              onSubmit={onSubmit}
              data-testid="todo-item-form"
              hidden={todoItem !== null && drawerTab !== "details"}
              className="flex flex-col gap-4"
            >
              <ErrorSummary message={itemSummary} />
              {itemConflict ? (
                <div>
                  <Button type="button" variant="secondary" onClick={reloadItem}>
                    {messages.todoItems.reload}
                  </Button>
                </div>
              ) : null}
              {projectOptions.length === 0 ? (
                <input
                  type="hidden"
                  name="projectId"
                  value={todoItem?.ProjectId ?? projectId ?? ""}
                />
              ) : null}
              {activityOptions.length === 0 ? (
                <input type="hidden" name="dailyActivityId" value={linkedActivityId} />
              ) : null}
              <input
                type="hidden"
                name="projectOrActivity"
                value={selectedProjectId ? "Project" : linkedActivityId ? "Daily Activity" : "None"}
              />
              {todoItem ? (
                <>
                  <input type="hidden" name="todoItemId" value={todoItem.TodoItemId} />
                  <input type="hidden" name="rowVer" value={shownItemRowVer} />
                  <StoredDates
                    dates={{
                      startDate: todoItem.StartDate,
                      dueDate: todoItem.DueDate,
                    }}
                  />
                </>
              ) : null}

              <fieldset disabled={!canEdit} className="space-y-4 text-xs">
                <section className="space-y-4">
                  <Field
                    label={messages.todoItems.todoItem}
                    name="todoItem"
                    errors={form.errors.todoItem}
                    labelClassName="text-[11px] font-semibold text-ink-muted"
                  >
                    <Input
                      name="todoItem"
                      placeholder="Enter task title..."
                      className="rounded-lg px-3 py-2 text-sm font-medium"
                      defaultValue={todoItem?.TodoItem ?? ""}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    {projectOptions.length > 0 ? (
                      <Field
                        label={messages.todoItems.project}
                        name="projectId"
                        labelClassName={compactLabel}
                      >
                        <Select
                          name="projectId"
                          value={selectedProjectId}
                          onChange={(event) => setSelectedProjectId(event.target.value)}
                          className="text-xs"
                        >
                          <option value="">No project</option>
                          {projectOptions.map((project) => (
                            <option key={project.id} value={project.id}>
                              {project.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ) : (
                      <Field
                        label={messages.todoItems.project}
                        name="projectId"
                        labelClassName={compactLabel}
                      >
                        <Input
                          name="projectIdDisplay"
                          disabled
                          value={
                            todoItem?.ProjectId ? `Project #${todoItem.ProjectId}` : "No project"
                          }
                        />
                      </Field>
                    )}
                    <Field
                      label={messages.todoItems.todoType}
                      name="todoType"
                      labelClassName={compactLabel}
                    >
                      <ListSelect
                        list="todo-item.type"
                        current={todoItem?.TodoType}
                        name="todoType"
                        defaultValue={todoItem?.TodoType ?? ""}
                        className="text-xs"
                      >
                        <option value="">{messages.datasheet.noValue}</option>
                      </ListSelect>
                    </Field>
                    <Field
                      label={messages.todoItems.status}
                      name="status"
                      labelClassName={compactLabel}
                    >
                      <ListSelect
                        list="todo-item.status"
                        current={todoItem?.Status}
                        name="status"
                        defaultValue={todoItem?.Status ?? ""}
                        className="text-xs"
                      >
                        <option value="">{messages.todoItems.allStatuses}</option>
                      </ListSelect>
                    </Field>
                    <Field
                      label={messages.todoItems.priority}
                      name="priority"
                      labelClassName={compactLabel}
                    >
                      <ListSelect
                        list="todo-item.priority"
                        current={todoItem?.Priority}
                        name="priority"
                        defaultValue={todoItem?.Priority ?? ""}
                        className="text-xs"
                      >
                        <option value="">{messages.todoItems.allPriorities}</option>
                      </ListSelect>
                    </Field>
                    <Field
                      label={messages.todoItems.startDate}
                      name="startDate"
                      errors={form.errors.startDate}
                      labelClassName={compactLabel}
                    >
                      <DatePicker
                        name="startDate"
                        className="text-xs"
                        defaultValue={todoItem ? toDateInput(todoItem.StartDate) : (newDay ?? "")}
                      />
                    </Field>
                    <Field
                      label={messages.todoItems.dueDate}
                      name="dueDate"
                      errors={form.errors.dueDate}
                      labelClassName={compactLabel}
                    >
                      <DatePicker
                        name="dueDate"
                        className="text-xs"
                        defaultValue={todoItem ? toDateInput(todoItem.DueDate) : (newDay ?? "")}
                      />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field
                      label={messages.todoItems.assignee}
                      name="assignee"
                      labelClassName={compactLabel}
                    >
                      <PersonPicker
                        personIdName="assigneePersonId"
                        textName="assignee"
                        className="text-xs"
                        allowAdd
                        defaultPersonId={todoItem?.AssigneePersonId}
                        defaultPersonName={todoItem?.AssigneePersonName}
                        defaultText={todoItem?.Assignee}
                        onSelect={canEdit ? markItemFormDirty : undefined}
                      />
                    </Field>
                    <Field
                      label={messages.todoItems.effort}
                      name="effortHours"
                      labelClassName={compactLabel}
                    >
                      <div className="flex items-center gap-1">
                        {[0.5, 1, 2, 4].map((hours) => (
                          <button
                            key={hours}
                            type="button"
                            data-effort={hours}
                            className={`rounded-md border px-1.5 py-1.5 text-[11px] font-medium ${
                              effortHours === String(hours)
                                ? "border-accent bg-accent-soft text-accent"
                                : "border-line text-ink-muted hover:border-accent hover:text-accent"
                            }`}
                            onClick={() => {
                              setEffortHours(String(hours));
                              markItemFormDirty();
                            }}
                          >
                            {hours}h
                          </button>
                        ))}
                        <Input
                          type="number"
                          name="effortHours"
                          step="0.5"
                          min="0"
                          className="w-14 text-center text-xs tabular-nums"
                          value={effortHours}
                          onChange={(event) => setEffortHours(event.target.value)}
                        />
                      </div>
                    </Field>
                  </div>
                  {todoItem ? (
                    <TimeOffBadge
                      full
                      personId={todoItem.AssigneePersonId}
                      day={occupiedDay(todoItem)}
                    />
                  ) : null}
                  {activityOptions.length > 0 ? (
                    <Field
                      label={messages.todoItems.linkedActivity}
                      name="dailyActivityId"
                      labelClassName={compactLabel}
                    >
                      <Combobox
                        name="dailyActivityId"
                        options={activityOptions}
                        defaultValue={linkedActivityId || undefined}
                        onSelect={(option) => {
                          setLinkedActivityId(option?.value ?? "");
                          markItemFormDirty();
                        }}
                      />
                    </Field>
                  ) : null}
                  <Field label={messages.todoItems.notes} name="notes">
                    <RichTextEditor name="notes" defaultValue={todoItem?.Notes} />
                  </Field>
                </section>
              </fieldset>
            </form>

            {/* Reminder tab: the to-do's one alert (TodoAlert), saved by its own form */}
            {todoItem && showAlertSection ? (
              <div
                ref={alertSectionRef}
                hidden={drawerTab !== "reminder"}
                className="space-y-4 text-xs"
                data-testid="todo-reminder-tab"
              >
                <Switch
                  label={RT.enable}
                  checked={reminderEnabled}
                  disabled={!canSaveAlert}
                  data-testid="todo-reminder-enabled"
                  onChange={(event) => {
                    setReminderEnabled(event.target.checked);
                    if (event.target.checked || todoAlert) markAlertFormDirty();
                    else clearAlertDirty();
                  }}
                  className="rounded-xl border border-line bg-surface-raised px-3.5 py-2 [&>span:first-child]:font-semibold"
                />
                {todoAlert && canUpdateAlert && !todoAlert.IsDismissed ? (
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    data-testid="todo-reminder-now"
                  >
                    <span className="text-[11px] font-semibold text-ink-muted">{RT.now}</span>
                    {canSnooze
                      ? (todoAlert.SnoozeOptions ?? "5,10,15")
                          .split(",")
                          .map((value) => value.trim())
                          .filter(Boolean)
                          .map((minutes) => (
                            <Button
                              key={minutes}
                              type="button"
                              size="compact"
                              variant="secondary"
                              pending={snoozePending}
                              data-testid={`snooze-${minutes}`}
                              onClick={() => onSnooze(Number(minutes))}
                            >
                              {RT.snoozeFor(snoozeLabel(Number(minutes)))}
                            </Button>
                          ))
                      : null}
                    <Button
                      type="button"
                      size="compact"
                      variant="secondary"
                      pending={snoozePending}
                      data-testid="dismiss-alert"
                      onClick={onDismiss}
                    >
                      {messages.todoItems.dismiss}
                    </Button>
                  </div>
                ) : null}
                {reminderSavable && canSaveAlert ? (
                  <form
                    id="todo-alert-form"
                    key={`${todoItem.TodoItemId}:${alertDay ?? ""}:${alertFormSeq}`}
                    noValidate
                    onBlur={alertForm.onBlur}
                    onChange={markAlertFormDirty}
                    onSubmit={onAlertSubmit}
                    data-testid="todo-alert-form"
                    className="space-y-4"
                  >
                    <ErrorSummary message={alertSummary} />
                    {alertConflict ? (
                      <div>
                        <Button type="button" variant="secondary" onClick={reloadAlert}>
                          {messages.todoItems.reload}
                        </Button>
                      </div>
                    ) : null}
                    <input type="hidden" name="todoItemId" value={todoItem.TodoItemId} />
                    {todoAlert ? (
                      <>
                        <input type="hidden" name="todoAlertId" value={todoAlert.TodoAlertId} />
                        <input type="hidden" name="rowVer" value={shownAlertRowVer} />
                      </>
                    ) : null}
                    <input
                      type="hidden"
                      name="isDismissed"
                      value={reminderEnabled ? "false" : "true"}
                    />
                    {/* The alert's own repeat (ADR-0059 keeps it apart from the to-do's): kept as saved. */}
                    <input type="hidden" name="repeatUnit" value={todoAlert?.RepeatUnit ?? ""} />
                    <input
                      type="hidden"
                      name="repeatInterval"
                      value={todoAlert?.RepeatInterval ? String(todoAlert.RepeatInterval) : ""}
                    />
                    <input type="hidden" name="snoozeOptions" value={snoozeStored(snoozePresets)} />
                    {!reminderEnabled ? (
                      <>
                        <input type="hidden" name="alertDay" value={reminderDay} />
                        <input type="hidden" name="alertTime" value={reminderClock} />
                        <input
                          type="hidden"
                          name="maxSnoozeCount"
                          value={todoAlert?.MaxSnoozeCount ?? ""}
                        />
                        <p className="p-6 text-center text-ink-muted">{RT.off}</p>
                      </>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold text-ink-muted">{RT.presets}</p>
                          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                            {(
                              [
                                [RT.atDue, 0, "minutes"],
                                [RT.before15m, 15, "minutes"],
                                [RT.before1h, 1, "hours"],
                                [RT.before24h, 24, "hours"],
                              ] as const
                            ).map(([label, value, unit]) => {
                              const active =
                                reminderMode === "offset" &&
                                leadValue === String(value) &&
                                leadUnit === unit;
                              return (
                                <button
                                  key={label}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => applyOffsetPreset(value, unit)}
                                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                                    active
                                      ? "border-accent bg-accent-soft text-accent"
                                      : "border-line bg-surface text-ink-muted hover:border-accent"
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="space-y-2 rounded-xl border border-line p-3">
                          <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                            <input
                              type="radio"
                              name="reminderMode"
                              checked={reminderMode === "offset"}
                              onChange={() => setReminderMode("offset")}
                              className="text-accent"
                            />
                            <span>{RT.offset}</span>
                          </label>
                          <div className="flex items-center gap-2 pl-5">
                            <Input
                              type="number"
                              step="0.5"
                              min="0"
                              aria-label={RT.leadValue}
                              value={leadValue}
                              onChange={(event) => {
                                setLeadValue(event.target.value);
                                setReminderMode("offset");
                              }}
                              className="w-24 text-xs tabular-nums"
                            />
                            <Select
                              aria-label={RT.leadUnit}
                              value={leadUnit}
                              onChange={(event) => {
                                setLeadUnit(event.target.value as LeadUnit);
                                setReminderMode("offset");
                              }}
                              className="min-w-0 flex-1 text-xs"
                            >
                              {LEAD_UNITS.map((unit) => (
                                <option key={unit} value={unit}>
                                  {RT.beforeDue(unit)}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <p className="pl-5 text-[11px] text-ink-muted">
                            {RT.firesAt(reminderDay, reminderClock)}
                          </p>
                        </div>
                        <div className="space-y-2 rounded-xl border border-line p-3">
                          <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                            <input
                              type="radio"
                              name="reminderMode"
                              checked={reminderMode === "specific"}
                              onChange={switchToSpecific}
                              className="text-accent"
                            />
                            <span>{RT.specific}</span>
                          </label>
                          <div className="grid grid-cols-2 gap-2 pl-5">
                            <Field
                              label={messages.todoItems.alertDay}
                              name="alertDay"
                              errors={alertForm.errors.alertDay}
                              labelClassName="sr-only"
                            >
                              <DatePicker
                                name="alertDay"
                                className="text-xs"
                                value={reminderDay}
                                onChange={(event) => {
                                  switchToSpecific();
                                  setReminderDate(event.target.value);
                                }}
                              />
                            </Field>
                            <Field
                              label={messages.todoItems.alertTime}
                              name="alertTime"
                              errors={alertForm.errors.alertTime}
                              labelClassName="sr-only"
                            >
                              <Input
                                type="time"
                                name="alertTime"
                                className="text-xs"
                                value={reminderClock}
                                onChange={(event) => {
                                  switchToSpecific();
                                  setReminderTime(event.target.value);
                                }}
                              />
                            </Field>
                          </div>
                          <div className="flex flex-wrap gap-1 pl-5 pt-1">
                            {(
                              [
                                [RT.weekdayMon, 1],
                                [RT.weekdayWed, 3],
                                [RT.weekdayFri, 5],
                              ] as const
                            ).map(([label, weekday]) => (
                              <button
                                key={label}
                                type="button"
                                onClick={() => {
                                  switchToSpecific();
                                  setReminderDate(nextWeekday(weekday));
                                  markAlertFormDirty();
                                }}
                                className="rounded bg-surface-raised px-2 py-0.5 text-[10.5px] font-medium text-ink-muted hover:bg-accent-soft"
                              >
                                {RT.next(label)}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-3 rounded-xl border border-line p-3">
                          <p className="font-semibold text-ink">{RT.snoozeChips}</p>
                          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6">
                            <div className="min-w-0 space-y-2">
                              <p className={compactLabel}>{RT.quickOptions}</p>
                              <div className="flex flex-wrap gap-1.5">
                                {snoozePresets.map((preset) => (
                                  <span
                                    key={preset}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface-raised pr-1.5 pl-3 text-[11px] font-medium text-ink"
                                  >
                                    {preset}
                                    <button
                                      type="button"
                                      aria-label={RT.removeChip(preset)}
                                      onClick={() => {
                                        setSnoozePresets((current) =>
                                          current.filter((value) => value !== preset),
                                        );
                                        markAlertFormDirty();
                                      }}
                                      className="grid size-5 place-items-center rounded-full text-ink-muted hover:bg-surface hover:text-danger"
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Input
                                  value={newSnoozeInput}
                                  aria-label={RT.addChip}
                                  aria-invalid={snoozeInputError ? true : undefined}
                                  onChange={(event) => {
                                    setNewSnoozeInput(event.target.value);
                                    setSnoozeInputError(null);
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key !== "Enter") return;
                                    event.preventDefault();
                                    addSnoozePreset();
                                  }}
                                  className="h-8 min-h-8 w-24 text-xs"
                                />
                                <Button
                                  type="button"
                                  size="compact"
                                  variant="secondary"
                                  onClick={addSnoozePreset}
                                >
                                  {RT.add}
                                </Button>
                              </div>
                              {snoozeInputError ? (
                                <p role="alert" className="text-[11px] text-danger">
                                  {snoozeInputError}
                                </p>
                              ) : null}
                            </div>
                            <div className="w-28">
                              <Field
                                label={messages.todoItems.maxSnoozeCount}
                                name="maxSnoozeCount"
                                errors={alertForm.errors.maxSnoozeCount}
                                labelClassName={compactLabel}
                              >
                                <Input
                                  type="number"
                                  name="maxSnoozeCount"
                                  min={0}
                                  max={99}
                                  defaultValue={
                                    todoAlert?.MaxSnoozeCount != null
                                      ? String(todoAlert.MaxSnoozeCount)
                                      : ""
                                  }
                                  className="h-8 min-h-8 w-16 text-xs tabular-nums"
                                />
                              </Field>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </form>
                ) : null}
                {todoAlert && canDeleteAlert ? (
                  <div className="border-t border-line pt-3">
                    <Button
                      type="button"
                      size="compact"
                      variant="danger"
                      data-testid="todo-alert-remove"
                      onClick={() => setConfirmRemoveAlert(true)}
                    >
                      {messages.todoItems.removeAlert}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {todoItem ? (
              <div hidden={drawerTab !== "recurrence"}>
                <TodoRecurrenceSection
                  key={todoItem.TodoItemId}
                  todoItemId={todoItem.TodoItemId}
                  rowVer={todoItem.RowVer}
                  startDate={toDateInput(todoItem.StartDate) || null}
                  recurrence={todoRecurrence}
                  canEdit={canEdit}
                  onDirtyChange={onRepeatDirtyChange}
                />
              </div>
            ) : null}
          </div>
          <div
            data-testid="todo-inspector-footer"
            className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface-raised px-5 py-3"
          >
            <div className="flex items-center gap-2">
              {todoItem && canDelete ? (
                <Button
                  type="button"
                  variant="danger"
                  size="compact"
                  className="px-3 py-2 text-xs"
                  data-testid="todo-item-delete"
                  onClick={() => setConfirmDelete(true)}
                >
                  {messages.actions.delete}
                </Button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="compact"
                className="px-3.5 py-2 text-xs"
                onClick={requestClose}
              >
                {messages.actions.cancel}
              </Button>
              {canEdit ? (
                <Button
                  type={
                    drawerTab === "details" ||
                    (drawerTab === "reminder" && reminderSavable && canSaveAlert) ||
                    drawerTab === "recurrence"
                      ? "submit"
                      : "button"
                  }
                  size="compact"
                  className="px-4 py-2 text-xs"
                  pending={itemPending || alertPending}
                  data-testid={
                    drawerTab === "details"
                      ? "todo-item-save"
                      : drawerTab === "reminder"
                        ? "todo-alert-save"
                        : "todo-repeat-save"
                  }
                  form={
                    drawerTab === "details"
                      ? "todo-item-form"
                      : drawerTab === "reminder"
                        ? "todo-alert-form"
                        : "todo-repeat-form"
                  }
                >
                  {messages.todoItems.saveChanges}
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        {todoItem ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={messages.confirmDelete.title(
              messages.todoItems.entity,
              todoItem.TodoItem ?? messages.app.untitled,
            )}
            body={messages.confirmDelete.body}
            confirmLabel={messages.actions.delete}
            onConfirm={onDelete}
            pending={itemPending}
          />
        ) : null}
        {todoItem && todoAlert && canDeleteAlert ? (
          <ConfirmDialog
            open={confirmRemoveAlert}
            onOpenChange={setConfirmRemoveAlert}
            title={messages.todoItems.removeAlertTitle}
            body={messages.todoItems.removeAlertBody}
            confirmLabel={messages.todoItems.removeAlert}
            onConfirm={onRemoveAlert}
            pending={alertPending}
          />
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={onUnsavedOpenChange}
        title={messages.feedback.unsavedChangesTitle}
        body={messages.feedback.unsavedChangesBody}
        confirmLabel={messages.feedback.discard}
        onConfirm={discardAndNavigate}
      />
    </>
  );
}
