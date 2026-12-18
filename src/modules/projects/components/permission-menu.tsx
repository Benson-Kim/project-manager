"use client";

import { UndoIcon } from "@/components/ui/action-icons";
import { ContextMenu } from "@/components/ui/context-menu";
import { MenuButton, MenuSeparator } from "@/components/ui/menu";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { Mark } from "./permission-cell";
import type { Place } from "./permission-grid-nav";
import {
  SECTION_LABELS,
  VERB_LABELS,
  cellState,
  changedSections,
  type CellAction,
  type Draft,
  type PermissionGroup,
  type SectionAction,
} from "./permission-matrix";

const P = projectsMessages.permissions;

const RESET = <UndoIcon className="size-3.5" />;

interface PermissionMenuProps {
  place: Place;
  draft: Draft;
  /** The groups and rows in view. */
  groups: readonly PermissionGroup[];
  onSet: (place: Place, action: CellAction) => void;
  onRows: (place: Place, action: SectionAction) => void;
}

/**
 * The menu of one place in the permissions grid (ADR-0099), from a right-click, the keyboard, a
 * column heading, ⋮ or a tap: what its buttons do, in words.
 */
export function PermissionMenu({
  at,
  container,
  onClose,
  ...rest
}: PermissionMenuProps & {
  at: { x: number; y: number };
  container: HTMLElement | null;
  onClose: () => void;
}) {
  return (
    <ContextMenu at={at} label={menuName(rest)} container={container} onClose={onClose}>
      <PlaceItems {...rest} />
    </ContextMenu>
  );
}

function menuName({ place, groups }: PermissionMenuProps): string {
  switch (place.kind) {
    case "column":
      return VERB_LABELS[place.verb];
    case "group":
      return groups.find((group) => group.key === place.group)?.label ?? "";
    case "section":
      return SECTION_LABELS[place.module];
    case "cell":
      return P.cell(VERB_LABELS[place.verb], SECTION_LABELS[place.module]);
  }
}

function PlaceItems({ place, draft, groups, onSet, onRows }: PermissionMenuProps) {
  const changed = changedSections(draft);

  if (place.kind === "column") {
    return (
      <>
        <MenuButton icon={<Mark of="allow" />} onClick={() => onSet(place, "allow")}>
          {P.allowColumn}
        </MenuButton>
        <MenuButton icon={<Mark of="deny" />} onClick={() => onSet(place, "deny")}>
          {P.denyColumn}
        </MenuButton>
        <MenuSeparator />
        <MenuButton icon={RESET} onClick={() => onSet(place, "default")}>
          {P.resetColumn}
        </MenuButton>
      </>
    );
  }

  if (place.kind === "group") {
    const modules = groups.find((group) => group.key === place.group)?.modules ?? [];
    return (
      <>
        <MenuButton onClick={() => onRows(place, "read")}>{P.groupReadOnly}</MenuButton>
        <MenuButton onClick={() => onRows(place, "hide")}>{P.hide}</MenuButton>
        {modules.some((module) => changed.has(module)) ? (
          <MenuButton icon={RESET} onClick={() => onRows(place, "reset")}>
            {P.resetGroup}
          </MenuButton>
        ) : null}
      </>
    );
  }

  const cell = place.kind === "cell" ? cellState(draft, place.module, place.verb) : null;
  return (
    <>
      {cell && !cell.locked ? (
        <>
          <MenuButton
            icon={<Mark of="allow" />}
            checked={cell.override === "allow"}
            onClick={() => onSet(place, "allow")}
          >
            {P.allow}
          </MenuButton>
          <MenuButton
            icon={<Mark of="deny" />}
            checked={cell.override === "deny"}
            onClick={() => onSet(place, "deny")}
          >
            {P.deny}
          </MenuButton>
          <MenuButton
            icon={RESET}
            checked={cell.override === null}
            onClick={() => onSet(place, "default")}
          >
            {P.toDefault(cell.byDefault)}
          </MenuButton>
          <MenuSeparator />
        </>
      ) : null}
      <MenuButton onClick={() => onRows(place, "full")}>{P.full}</MenuButton>
      <MenuButton onClick={() => onRows(place, "read")}>{P.readOnly}</MenuButton>
      <MenuButton onClick={() => onRows(place, "hide")}>{P.hide}</MenuButton>
      {changed.has(place.module) ? (
        <MenuButton icon={RESET} onClick={() => onRows(place, "reset")}>
          {P.resetSection}
        </MenuButton>
      ) : null}
    </>
  );
}
