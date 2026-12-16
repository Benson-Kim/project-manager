"use client";

import { useMemo, useState } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Combobox, type ComboboxOption } from "@/components/ui/form/combobox";
import { Input } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { errors as errorsMessages } from "@/lib/messages/common";
import { people as peopleMessages } from "@/lib/messages/projects";
import { createPersonAction } from "../actions";
import { personLabel, pickerChoices } from "../schemas/person-ref";
import type { Person } from "../schemas/person";
import { usePeople } from "./use-people";

const P = peopleMessages.picker;

/**
 * Pick a person from the directory, or type a name for someone it does not hold. The two submit
 * under separate names and only one of them carries a value, which is the rule the row keeps.
 * Until the directory has loaded, and if it cannot be read, the box is a plain name field, so a
 * form never stops working because of the directory. A linked person shows by name there, for
 * display only: the link submits unchanged and no typed name goes with it. With `allowAdd`,
 * "Add as a new person" puts the typed name in the directory and picks it.
 */
export function PersonPicker({
  personIdName,
  textName,
  defaultPersonId,
  defaultPersonName,
  defaultText,
  people: given,
  maxLength = 255,
  allowAdd = false,
  className,
  onSelect,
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
  people?: readonly Person[];
  maxLength?: number;
  allowAdd?: boolean;
  className?: string;
  onSelect?: (option: ComboboxOption | null) => void;
}) {
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const { people } = usePeople(given);
  const [added, setAdded] = useState<readonly ComboboxOption[]>([]);
  const [picked, setPicked] = useState<number | null>(defaultPersonId ?? null);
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
          onChange={(e) => setTypedWhileLoading(e.target.value)}
          onFocus={() => setFocusedWhileLoading(true)}
          onBlur={() => setFocusedWhileLoading(false)}
        />
      </div>
    );

  function addPerson(text: string) {
    const typed = text.trim();
    if (!typed) return;
    void createPersonAction({ displayName: typed, reuseByName: true })
      .then((result) => {
        if (!result.ok) {
          toast({ variant: "error", title: result.error.message });
          return;
        }
        const option = { value: String(result.data.personId), label: typed };
        setAdded((all) => (all.some((o) => o.value === option.value) ? all : [...all, option]));
        setPicked(result.data.personId);
        setGeneration((g) => g + 1);
        onSelect?.(option);
        announce(P.added(typed));
      })
      .catch(() => {
        toast({ variant: "error", title: errorsMessages.INTERNAL });
      });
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
        addNew={allowAdd ? { label: P.addPerson, onChoose: addPerson } : undefined}
      />
    </div>
  );
}
