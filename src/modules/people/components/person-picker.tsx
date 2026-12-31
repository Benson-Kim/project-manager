"use client";

import { errors as errorsMessages } from "@/lib/messages/common";
import { people as peopleMessages } from "@/lib/messages/projects";
import { useMemo, useState } from "react";
import { Combobox, type ComboboxOption } from "@/components/ui/form/combobox";
import { Input } from "@/components/ui/form/inputs";
import { OwnEvents } from "@/components/ui/form/own-events";
import { useToast } from "@/components/ui/toast";
import { personAddRightsAction } from "../actions";
import { personLabel, pickerChoices, type PersonOption } from "../schemas/person-ref";
import { PersonFormDialog } from "./person-form-dialog";
import { usePeople } from "./use-people";

const P = peopleMessages.picker;

interface Adding {
  name: string;
  details: boolean;
  rate: boolean;
}

/**
 * Pick a person from the directory, or type a name for someone it does not hold. The two submit
 * under separate names and only one of them carries a value, which is the rule the row keeps.
 * Until the directory has loaded, and if it cannot be read, the box is a plain name field, so a
 * form never stops working because of the directory. A linked person shows by name there, for
 * display only: the link submits unchanged and no typed name goes with it.
 * "Add as a new person" opens the add-person dialog on the typed name and picks who it adds.
 */
export function PersonPicker({
  personIdName,
  textName,
  defaultPersonId,
  defaultPersonName,
  defaultText,
  people: given,
  maxLength = 255,
  className,
  onSelect,
  keepName,
  onValue,
}: {
  /** The field the picked person's id submits under. */
  personIdName: string;
  /** The field a typed name submits under. */
  textName: string;
  defaultPersonId?: number | null;
  /** The linked person's name as the record holds it, shown while the directory loads. */
  defaultPersonName?: string | null;
  defaultText?: string | null;
  /** The directory, when the page already holds it; left out, the picker reads it. */
  people?: readonly PersonOption[];
  maxLength?: number;
  className?: string;
  onSelect?: (option: ComboboxOption | null) => void;
  /** The record keeps the name beside the link, so a pick submits both. */
  keepName?: boolean;
  /** Hears the name and link as they stand, for a form that holds them in state. */
  onValue?: (name: string, personId: string) => void;
}) {
  const { toast } = useToast();
  const { people } = usePeople(given);
  const [added, setAdded] = useState<readonly ComboboxOption[]>([]);
  const [picked, setPicked] = useState<number | null>(defaultPersonId ?? null);
  const [adding, setAdding] = useState<Adding | null>(null);
  // The box keeps its own choice; a new key starts it again on a newly added person.
  const [generation, setGeneration] = useState(0);
  // The plain field stands in until the directory loads; what was typed there, and the caret,
  // carry over to the box that replaces it.
  const [typedWhileLoading, setTypedWhileLoading] = useState<string | null>(null);
  const [focusedWhileLoading, setFocusedWhileLoading] = useState(false);
  const options = useMemo(
    () => (people ? [...pickerChoices(people, defaultPersonId), ...added] : []),
    [people, defaultPersonId, added],
  );

  if (!people && defaultPersonId)
    return (
      <div className={className}>
        <input type="hidden" name={personIdName} value={defaultPersonId} />
        <input type="hidden" name={textName} value="" />
        <Input
          value={personLabel(defaultPersonName, defaultText) ?? ""}
          readOnly
          aria-readonly
          placeholder={P.typeName}
          data-testid="person-picker-text"
        />
      </div>
    );

  if (!people)
    return (
      <div className={className}>
        <input type="hidden" name={personIdName} value="" />
        <Input
          name={textName}
          maxLength={maxLength}
          defaultValue={defaultText ?? ""}
          placeholder={P.typeName}
          data-testid="person-picker-text"
          onChange={(e) => {
            setTypedWhileLoading(e.target.value);
            onValue?.(e.target.value, "");
          }}
          onFocus={() => setFocusedWhileLoading(true)}
          onBlur={() => setFocusedWhileLoading(false)}
        />
      </div>
    );

  function openAdd(text: string) {
    void personAddRightsAction({})
      .then((result) => {
        if (result.ok) setAdding({ name: text.trim(), ...result.data });
        else toast({ variant: "error", title: result.error.message });
      })
      .catch(() => toast({ variant: "error", title: errorsMessages.INTERNAL }));
  }

  function pickAdded({ personId, displayName }: { personId: number; displayName: string }) {
    const option = { value: String(personId), label: displayName };
    setAdded((all) => [...all.filter((o) => o.value !== option.value), option]);
    setPicked(personId);
    setGeneration((g) => g + 1);
    onSelect?.(option);
    onValue?.(displayName, option.value);
  }

  return (
    <div data-testid="person-picker" className={className}>
      <Combobox
        key={generation}
        name={personIdName}
        freeTextName={textName}
        options={options}
        defaultValue={picked ? String(picked) : ""}
        defaultFreeText={picked ? undefined : (typedWhileLoading ?? defaultText ?? undefined)}
        autoFocus={focusedWhileLoading}
        placeholder={P.placeholder}
        onSelect={onSelect}
        keepName={keepName}
        onValue={onValue}
        addNew={{ label: P.addPerson, onChoose: openAdd }}
        ambiguousNote={P.twoNamed}
      />
      {adding ? (
        <OwnEvents>
          <PersonFormDialog
            person={null}
            canEditAll={adding.details}
            canSetRate={adding.rate}
            initialName={adding.name}
            onCreated={pickAdded}
            onClose={() => setAdding(null)}
          />
        </OwnEvents>
      ) : null}
    </div>
  );
}
