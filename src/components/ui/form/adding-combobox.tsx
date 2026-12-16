"use client";

import { useMemo, useState } from "react";
import { Combobox, type ComboboxOption, type ComboboxProps } from "./combobox";
import { OwnEvents } from "./own-events";

/** What a picker hands the dialog that adds an option it does not have yet. */
export interface AddDialogProps {
  /** What was typed in the box: the new record's name to start from. */
  name: string;
  /** Takes the saved record, which the box then picks. */
  onCreated: (option: ComboboxOption) => void;
  onClose: () => void;
}

/** "Add a …" in a picker: its wording, and the dialog it opens. */
export interface AddNew {
  label: string;
  dialog: (props: AddDialogProps) => React.ReactNode;
}

/**
 * The shared Combobox whose list can start with "Add a …": the dialog opens on the typed name, and
 * what it saves is picked. Without `add` it is the plain box.
 */
export function AddingCombobox({
  options,
  defaultValue,
  onSelect,
  add,
  ...rest
}: Omit<ComboboxProps, "addNew" | "onPick"> & { add?: AddNew }) {
  const [added, setAdded] = useState<readonly ComboboxOption[]>([]);
  const [typed, setTyped] = useState<string | null>(null);
  // The box keeps its own choice; a new key starts it again on what was just added.
  const [picked, setPicked] = useState<{ value: string; generation: number } | null>(null);
  const choices = useMemo(() => withAdded(options, added), [options, added]);

  return (
    <>
      <Combobox
        {...rest}
        key={picked?.generation ?? 0}
        options={choices}
        defaultValue={picked?.value ?? defaultValue}
        onSelect={onSelect}
        addNew={add ? { label: add.label, onChoose: setTyped } : undefined}
      />
      {add && typed !== null ? (
        <OwnEvents>
          {add.dialog({
            name: typed,
            onClose: () => setTyped(null),
            onCreated: (option) => {
              setAdded((all) => [...all, option]);
              setPicked((last) => ({
                value: option.value,
                generation: (last?.generation ?? 0) + 1,
              }));
              setTyped(null);
              onSelect?.(option);
            },
          })}
        </OwnEvents>
      ) : null}
    </>
  );
}

/** The page's options, then those added here that it has not loaded yet. */
export function withAdded<T extends { value: string }>(
  options: readonly T[],
  added: readonly T[],
): T[] {
  const known = new Set(options.map((o) => o.value));
  return [...options, ...added.filter((o) => !known.has(o.value))];
}
