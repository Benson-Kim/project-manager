"use client";

import { useId, type Ref } from "react";
import { actions } from "@/lib/messages/common";
import { todoItems } from "@/lib/messages/todos";
import { runsOvernight } from "../schemas/todo-schedule";
import {
  DRAG_TYPE,
  accentButton,
  draftSlot,
  fieldClass,
  labelClass,
  navButton,
  type Draft,
  type Edit,
} from "./todo-planner-helpers";

const P = todoItems.planner;

export function TitleField({
  value,
  onChange,
  disabled,
  inputRef,
}: {
  value: string;
  onChange: (title: string) => void;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <label className={`${labelClass} min-w-48 flex-1`}>
      {P.title}
      <input
        ref={inputRef}
        className={fieldClass}
        value={value}
        maxLength={255}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function SlotFields({
  days,
  draft,
  onChange,
}: {
  days: string[];
  draft: Draft;
  onChange: (draft: Draft) => void;
}) {
  const dayId = useId();
  const slot = draftSlot(draft);
  const overnight = slot && runsOvernight(slot) ? slot : null;
  const time = (key: "start" | "end") => (
    <label className={labelClass}>
      {P[key]}
      <input
        className={`${fieldClass} w-20 tabular-nums`}
        value={draft[key]}
        inputMode="numeric"
        maxLength={5}
        pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
        title={P.timeFormat}
        onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      <div className={labelClass}>
        <label htmlFor={dayId}>{P.day}</label>
        <select
          id={dayId}
          className={fieldClass}
          value={draft.day}
          onChange={(e) => onChange({ ...draft, day: e.target.value })}
        >
          {days.includes(draft.day) ? null : <option value={draft.day}>{draft.day}</option>}
          {days.map((day) => (
            <option key={day} value={day}>
              {day}
            </option>
          ))}
        </select>
      </div>
      {time("start")}
      {time("end")}
      {overnight ? (
        <p role="status" data-testid="planner-overnight" className="w-full text-xs text-ink-muted">
          {P.endsNextDay(overnight.end.slice(11, 16), overnight.end.slice(0, 10))}
        </p>
      ) : null}
    </>
  );
}

export function PlannerNewEntryForm({
  formRef,
  days,
  draft,
  pending,
  onChange,
  onSave,
  onCancel,
}: {
  formRef: Ref<HTMLFormElement>;
  days: string[];
  draft: Edit;
  pending: boolean;
  onChange: (next: Edit) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      ref={formRef}
      data-testid="planner-entry-form"
      className="flex flex-wrap items-end gap-2 rounded-md border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <TitleField value={draft.title} onChange={(title) => onChange({ ...draft, title })} />
      <SlotFields days={days} draft={draft} onChange={(d) => onChange({ ...draft, ...d })} />
      <button type="submit" className={accentButton} disabled={pending}>
        {P.save}
      </button>
      <button type="button" className={navButton} onClick={onCancel}>
        {P.cancel}
      </button>
    </form>
  );
}

export function PlannerSelectedEntryForm({
  formRef,
  titleRef,
  days,
  draft,
  pending,
  editable,
  deletable,
  waiting,
  onChange,
  onSave,
  onOpen,
  onUnschedule,
  onDelete,
  onCancel,
}: {
  formRef: Ref<HTMLFormElement>;
  titleRef: Ref<HTMLInputElement>;
  days: string[];
  draft: Edit;
  pending: boolean;
  editable: boolean;
  deletable: boolean;
  waiting: boolean;
  onChange: (next: Edit) => void;
  onSave: () => void;
  onOpen: () => void;
  onUnschedule: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      ref={formRef}
      data-testid="planner-selected"
      className="flex flex-wrap items-end gap-2 rounded-md border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <TitleField
        value={draft.title}
        onChange={(title) => onChange({ ...draft, title })}
        disabled={!editable}
        inputRef={titleRef}
      />
      {waiting ? (
        <p data-testid="planner-held-hint" className="w-full text-xs text-ink-muted">
          {P.heldHint}
        </p>
      ) : null}
      <SlotFields days={days} draft={draft} onChange={(d) => onChange({ ...draft, ...d })} />
      <button type="submit" className={accentButton} disabled={pending || !editable}>
        {P.save}
      </button>
      <button type="button" className={navButton} onClick={onOpen}>
        {P.open}
      </button>
      {waiting ? null : (
        <button
          type="button"
          className={navButton}
          disabled={pending || !editable}
          onClick={onUnschedule}
        >
          {P.unschedule}
        </button>
      )}
      {deletable ? (
        <button type="button" className={navButton} disabled={pending} onClick={onDelete}>
          {actions.delete}
        </button>
      ) : null}
      <button type="button" className={navButton} onClick={onCancel}>
        {P.cancel}
      </button>
    </form>
  );
}

export function PlannerTodosSidebar({
  search,
  unplaced,
  canEdit,
  days,
  placeId,
  placeDraft,
  pending,
  onSearch,
  onPlaceIdChange,
  onPlaceDraftChange,
  onPlace,
}: {
  search: string;
  unplaced: readonly { todoItemId: number; title: string; projectName?: string | null }[];
  canEdit: boolean;
  days: string[];
  placeId: string;
  placeDraft: Draft;
  pending: boolean;
  onSearch: (query: string) => void;
  onPlaceIdChange: (id: string) => void;
  onPlaceDraftChange: (draft: Draft) => void;
  onPlace: () => void;
}) {
  const placeSelectId = useId();
  return (
    <aside
      id="planner-todos"
      data-testid="planner-todos"
      className="flex w-full flex-col gap-2 rounded-md border border-line p-3 lg:w-72"
    >
      <h2 className="text-heading font-semibold text-ink">{P.todos}</h2>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("find") ?? "").trim();
          onSearch(value);
        }}
      >
        <input
          type="search"
          name="find"
          defaultValue={search}
          aria-label={P.findTodos}
          placeholder={P.findTodos}
          data-testid="planner-find"
          className="min-h-control w-full rounded-md border border-line bg-surface px-2 text-sm text-ink"
        />
      </form>
      {unplaced.length === 0 ? (
        <p className="text-sm text-ink-muted">{P.noTodos}</p>
      ) : (
        <>
          <p className="text-xs text-ink-muted">{P.dragHint}</p>
          <ul
            aria-label={P.todos}
            tabIndex={0}
            className="flex max-h-64 flex-col gap-1 overflow-y-auto"
          >
            {unplaced.map((todo) => (
              <li
                key={todo.todoItemId}
                draggable={canEdit}
                data-testid="planner-todo"
                className="cursor-grab rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-ink"
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_TYPE, String(todo.todoItemId));
                  e.dataTransfer.effectAllowed = "move";
                }}
              >
                <span className="block truncate">{todo.title}</span>
                {todo.projectName ? (
                  <span className="block truncate text-xs text-ink-muted">{todo.projectName}</span>
                ) : null}
              </li>
            ))}
          </ul>
          <form
            data-testid="planner-place"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onPlace();
            }}
          >
            <div className={`${labelClass} w-full`}>
              <label htmlFor={placeSelectId}>{P.todos}</label>
              <select
                id={placeSelectId}
                className={fieldClass}
                value={placeId}
                onChange={(e) => onPlaceIdChange(e.target.value)}
              >
                <option value="" />
                {unplaced.map((todo) => (
                  <option key={todo.todoItemId} value={todo.todoItemId}>
                    {todo.title}
                  </option>
                ))}
              </select>
            </div>
            <SlotFields days={days} draft={placeDraft} onChange={onPlaceDraftChange} />
            <button
              type="submit"
              className={accentButton}
              disabled={pending || !placeId || !canEdit}
            >
              {P.schedule}
            </button>
          </form>
        </>
      )}
    </aside>
  );
}
