"use client";

import { useState } from "react";
import { Combobox } from "@/components/ui/form/combobox";
import type { CellControlSlot } from "@/components/ui/data-view/datasheet";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import { people as peopleMessages } from "@/lib/messages/projects";
import { pickerChoices, type PersonCell } from "../schemas/person-ref";
import { usePeople } from "./use-people";

const P = peopleMessages.picker;

/**
 * A table cell that names a person: it types like any text cell and offers the directory while it
 * has been entered. A pick sends the person's id beside their name; typed text goes without one,
 * for the save to match. Text that names two people is held until one is picked.
 */
function PersonCellBox({ slot, personField }: { slot: CellControlSlot; personField: string }) {
  const [entered, setEntered] = useState(false);
  const { people } = usePeople(undefined, entered);
  const [initial] = useState(slot.value);
  return (
    <Combobox
      inCell
      freeTextName={personField}
      defaultFreeText={initial}
      options={people ? pickerChoices(people, null) : []}
      ariaLabel={slot.label}
      placeholder={slot.placeholder}
      invalid={slot.invalid}
      busy={slot.pending}
      ambiguousNote={P.twoNamed}
      keepTyped
      onFocus={() => setEntered(true)}
      onEscape={slot.onEscape}
      onCommit={(text, option, by) => {
        const untouched = !option && text === initial.trim();
        slot.onCommit(
          untouched ? initial : text,
          { [personField]: option?.value ?? (untouched ? (slot.extra[personField] ?? "") : "") },
          by,
        );
      }}
    />
  );
}

/** A list column that shows and edits a person: the name the row shows, the link sent beside it. */
export function personColumn<Row>(
  cell: PersonCell<Row>,
  spec: {
    key: string;
    header: string;
    priority: DataViewColumn<Row>["priority"];
    sort?: DataViewColumn<Row>["sort"];
    placeholder: string;
    maxLength?: number;
    render?: DataViewColumn<Row>["render"];
  },
): DataViewColumn<Row> {
  const value = (row: Row) => cell.label(row) ?? "";
  return {
    key: spec.key,
    header: spec.header,
    priority: spec.priority,
    sort: spec.sort,
    render: spec.render ?? value,
    edit: {
      kind: "text",
      field: cell.field,
      value,
      placeholder: spec.placeholder,
      maxLength: spec.maxLength,
      extra: (row) => ({ [cell.personField]: String(cell.link(row).personId ?? "") }),
      control: (slot) => <PersonCellBox slot={slot} personField={cell.personField} />,
    },
  };
}
