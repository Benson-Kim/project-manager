"use client";

import { buttonClass } from "./button-styles";
import { Chevron } from "./chevron";
import { rowActions } from "@/lib/messages/common";
import { Menu, MenuLink } from "./menu";
import { RowActions, type RowAction } from "./row-actions";
import { ToolbarEnd } from "./toolbar";

export interface SwitcherRecord {
  id: number;
  name: string;
  /** The page that shows it. */
  href: string;
}

/** What a record menu passes on to its switcher: the page's own tools, placed in the same bar. */
export interface SwitcherSlots {
  /** After the switcher: what works on the open record. */
  middle?: React.ReactNode;
  /** The page's tools at the bar's right end, before New. */
  end?: React.ReactNode;
}

/**
 * The open record's name, as a dropdown that only picks another, and the record's own actions
 * beside it (ADR-0097): Rename and Delete as icons. New makes another record rather than acting on
 * this one, so it sits last at the bar's right end. Used as a direct child of <Toolbar>. When the
 * bar is narrow a long name is cut first, then the actions go into ⋮.
 */
export function RecordSwitcher({
  label,
  records,
  current,
  testId,
  itemTestId,
  actions = [],
  create,
  onRename,
  middle,
  end,
}: SwitcherSlots & {
  /** What the records are, e.g. "Whiteboards". Also shown while none is open. */
  label: string;
  records: readonly SwitcherRecord[];
  current: { id: number; name: string } | null;
  testId: string;
  itemTestId?: string;
  actions?: readonly RowAction[];
  /** New: last at the bar's right end. */
  create?: RowAction;
  /** Renames the open record: double-click or F2 on its name. Left out without the right to. */
  onRename?: () => void;
}) {
  const making = create && !create.hidden ? create : null;
  return (
    <>
      <div className="flex max-w-max min-w-0 grow basis-64 items-center gap-2 print:hidden">
        {records.length > 0 ? (
          <div className="max-w-64 min-w-36 shrink-9999">
            <Menu
              label={current ? `${label}: ${current.name}` : label}
              align="start"
              testId={testId}
              onEdit={current ? onRename : undefined}
              trigger={
                <>
                  <span
                    className="min-w-0 grow truncate text-left"
                    title={
                      current && onRename
                        ? `${current.name}\n${rowActions.renameHint}`
                        : current?.name
                    }
                  >
                    {current?.name ?? label}
                  </span>
                  <span className="shrink-0">
                    <Chevron />
                  </span>
                </>
              }
              triggerClassName={`${buttonClass("secondary")} w-full`}
            >
              {records.map((record) => (
                <MenuLink
                  key={record.id}
                  href={record.href}
                  checked={record.id === current?.id}
                  testId={itemTestId}
                >
                  {record.name}
                </MenuLink>
              ))}
            </Menu>
          </div>
        ) : null}
        <RowActions actions={actions} testId={testId} className="shrink" />
      </div>
      {middle}
      {end || making ? (
        <ToolbarEnd fit>
          {end}
          {making ? (
            <button
              type="button"
              className={buttonClass("secondary")}
              title={making.name}
              aria-label={making.name}
              data-testid={making.testId}
              disabled={making.disabled}
              onClick={making.run}
            >
              {making.label}
            </button>
          ) : null}
        </ToolbarEnd>
      ) : null}
    </>
  );
}
