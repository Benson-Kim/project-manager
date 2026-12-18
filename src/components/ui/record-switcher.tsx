"use client";

import { buttonClass } from "./button-styles";
import { Chevron } from "./chevron";
import { Menu, MenuLink } from "./menu";
import { RowActions, type RowAction } from "./row-actions";

export interface SwitcherRecord {
  id: number;
  name: string;
  /** The page that shows it. */
  href: string;
}

/**
 * The open record's name, as a dropdown that only picks another, and the record's actions beside
 * it (ADR-0097). When the bar is narrow a long name is cut first, then the actions go into ⋮.
 */
export function RecordSwitcher({
  label,
  records,
  current,
  testId,
  itemTestId,
  actions = [],
}: {
  /** What the records are, e.g. "Whiteboards". Also shown while none is open. */
  label: string;
  records: readonly SwitcherRecord[];
  current: { id: number; name: string } | null;
  testId: string;
  itemTestId?: string;
  actions?: readonly RowAction[];
}) {
  return (
    <div className="flex max-w-max min-w-0 grow basis-64 items-center gap-2 print:hidden">
      {records.length > 0 ? (
        <div className="max-w-64 min-w-36 shrink-9999">
          <Menu
            label={current ? `${label}: ${current.name}` : label}
            align="start"
            testId={testId}
            trigger={
              <>
                <span className="min-w-0 grow truncate text-left" title={current?.name}>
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
  );
}
