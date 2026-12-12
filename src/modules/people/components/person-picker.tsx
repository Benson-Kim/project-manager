"use client";

import { useEffect, useState } from "react";
import { Combobox } from "@/components/ui/form/combobox";
import { useAnnouncer } from "@/components/ui/announcer";
import { useToast } from "@/components/ui/toast";
import { messages } from "@/lib/messages";
import { createPersonAction, listPeopleAction } from "../actions";
import type { Person } from "../schemas/person";

const M = messages.people;

/**
 * "Pick a person or type a name" (ADR-0089 §2.4) on the shared Combobox: the picked person's id
 * submits under `name`, a typed name that is no one in the list under `freeTextName`, and "Add as
 * a new person" puts the typed name in the directory and picks it.
 */
export function PersonPicker({
  name,
  freeTextName,
  defaultPersonId,
  defaultName,
  className,
}: {
  name: string;
  freeTextName: string;
  defaultPersonId: number | null;
  defaultName: string | null;
  className?: string;
}) {
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [people, setPeople] = useState<readonly Person[] | null>(null);
  const [picked, setPicked] = useState(defaultPersonId === null ? "" : String(defaultPersonId));
  // The box keeps its own choice; a new key starts it again on the loaded list or a new person.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let live = true;
    void listPeopleAction({}).then((result) => {
      if (!live || !result.ok) return;
      setPeople(result.data);
      setGeneration((g) => g + 1);
    });
    return () => {
      live = false;
    };
  }, []);

  const options = (people ?? []).map((p) => ({ value: String(p.personId), label: p.name }));
  // A linked person who left the active list still shows as the choice.
  if (picked && !options.some((o) => o.value === picked) && defaultName)
    options.push({ value: picked, label: defaultName });

  return (
    <div className={className}>
      <Combobox
        key={generation}
        name={name}
        freeTextName={freeTextName}
        options={options}
        defaultValue={picked || undefined}
        defaultFreeText={picked ? undefined : (defaultName ?? undefined)}
        placeholder={M.pickOrType}
        addNew={{
          label: M.addPerson,
          onChoose: (text) => {
            const typed = text.trim();
            if (!typed) return;
            void createPersonAction({ name: typed }).then((result) => {
              if (!result.ok) {
                toast({ variant: "error", title: result.error.message });
                return;
              }
              const person = result.data;
              setPeople((all) =>
                all?.some((p) => p.personId === person.personId) ? all : [...(all ?? []), person],
              );
              setPicked(String(person.personId));
              setGeneration((g) => g + 1);
              announce(M.added(person.name));
            });
          },
        }}
      />
    </div>
  );
}
