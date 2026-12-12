import type { CsvCell } from "@/lib/csv";
import { messages } from "@/lib/messages";
import { listedDates, type TodoItemListRow } from "./schemas/todo-item";

/**
 * The to-do list as rows for a CSV file (prototype "Export CSV"). COLUMNS is the one place a
 * column is declared, so the heading and the cells cannot drift apart. A repeating to-do shows
 * its next open occurrence's dates, as the list does. Formula-looking text is made safe by toCsv.
 */

const M = messages.todoItems;

interface Column {
  header: string;
  cell: (row: TodoItemListRow) => CsvCell;
}

/** A stored date as YYYY-MM-DD (dates are held as UTC midnight). */
const day = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

const COLUMNS: readonly Column[] = [
  { header: M.todoItem, cell: (r) => r.TodoItem },
  { header: M.export.project, cell: (r) => r.ProjectName },
  { header: M.status, cell: (r) => r.Status },
  { header: M.priority, cell: (r) => r.Priority },
  { header: M.assignee, cell: (r) => r.Assignee },
  { header: M.startDate, cell: (r) => day(listedDates(r).StartDate) },
  { header: M.dueDate, cell: (r) => day(listedDates(r).DueDate) },
  { header: M.export.type, cell: (r) => r.TodoType },
  {
    header: M.export.effortHours,
    cell: (r) => (r.EffortHours === null ? null : { number: String(r.EffortHours) }),
  },
  { header: M.export.repeats, cell: (r) => (r.Repeats ? M.export.yes : "") },
  { header: M.export.notes, cell: (r) => r.Notes },
];

export function todoCsvRows(rows: readonly TodoItemListRow[]): CsvCell[][] {
  return [COLUMNS.map((c) => c.header), ...rows.map((row) => COLUMNS.map((c) => c.cell(row)))];
}
