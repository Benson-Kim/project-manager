"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "@/components/ui/data-view/datasheet-cells";
import { Combobox, type ComboboxOption } from "@/components/ui/form/combobox";
import { Spinner } from "@/components/ui/spinner";
import {
  people as peopleMessages,
  stakeholders as stakeholdersMessages,
} from "@/lib/messages/projects";
import { usePeople } from "@/modules/people/components/use-people";
import type { StakeholderOption, TeamCandidate } from "../repository/stakeholder-options";
import { namesAPick, unpickedOptions, type PickedStakeholder } from "../stakeholder-picks";
import { StakeholderQuickCreate, useStakeholderQuickCreate } from "./stakeholder-quick-create";
import { useTeamCandidates } from "./use-team-candidates";
import {
  createMemberPick,
  directoryChoices,
  memberChoices,
  memberOf,
  withMade,
} from "../team-choices";

function PickFailure({ message }: { message: string | null }) {
  return message === null ? null : (
    <p role="alert" className="m-0 text-sm text-danger">
      {message}
    </p>
  );
}

/**
 * The shared stakeholder picker (ADR-0001: key deliverables use it), laid out like the project
 * team on the Overview: the people picked so far as a short list, each with its ×, and one
 * searchable box under it that adds whoever is chosen and empties for the next. Each row submits
 * a hidden `inputName` entry. A typed name that is not a stakeholder says so and links to the
 * project's stakeholders; with `canAdd` the list starts with "Add new", which opens a short form
 * under the box, and the new stakeholder is picked once saved. Team members who are not
 * stakeholders yet are listed too, and become one when picked.
 */
export function StakeholderMultiSelect({
  projectId,
  canAdd,
  options,
  selected,
  disabled,
  inputName,
  removeLabel,
  emptyPlaceholder,
  autoFocus,
  onAdd,
  onRemove,
}: {
  projectId: number;
  /** The viewer may create stakeholders (stakeholders:create); the action checks it again. */
  canAdd: boolean;
  options: StakeholderOption[];
  selected: readonly PickedStakeholder[];
  disabled: boolean;
  inputName: string;
  removeLabel: (name: string) => string;
  /** Shown when nobody is picked and nobody can be: read-only, or a project with no stakeholders. */
  emptyPlaceholder: string;
  autoFocus?: boolean;
  onAdd: (opt: StakeholderOption) => void;
  onRemove: (id: number) => void;
}) {
  const team = useTeamCandidates(disabled ? undefined : projectId);
  const [failure, setFailure] = useState<string | null>(null);
  const known = useMemo(() => withMade(options, team.made), [options, team.made]);
  const [adding, setAdding] = useState<TeamCandidate[]>([]);
  // The answer arrives after later renders, whose onAdd holds the picks made since.
  const addLatest = useRef(onAdd);
  useEffect(() => {
    addLatest.current = onAdd;
  }, [onAdd]);
  const choices = useMemo<ComboboxOption[]>(
    () => [
      ...unpickedOptions(known, selected).map((o) => ({
        value: String(o.stakeholderId),
        label: o.name,
      })),
      ...memberChoices(
        team.candidates.filter((c) => !adding.some((a) => a.personId === c.personId)),
      ),
    ],
    [known, selected, team.candidates, adding],
  );
  const byValue = useMemo(() => new Map(known.map((o) => [String(o.stakeholderId), o])), [known]);
  const add = useCallback(
    async (choice: ComboboxOption) => {
      setFailure(null);
      const member = memberOf(team.candidates, choice.value);
      if (!member) {
        const option = byValue.get(choice.value);
        if (option) onAdd(option);
        return;
      }
      setAdding((a) => [...a, member]);
      const made = await team.ensure(member.personId);
      setAdding((a) => a.filter((m) => m.personId !== member.personId));
      if (typeof made === "object" && made !== null) addLatest.current(made);
      else setFailure(made ?? stakeholdersMessages.teamMemberNotAdded(member.name));
    },
    [byValue, onAdd, team],
  );
  const quick = useStakeholderQuickCreate(canAdd);
  const noMatch = useCallback(
    (text: string) =>
      canAdd || namesAPick(selected, text) ? null : (
        <div data-testid="stakeholder-no-match" className="flex flex-wrap items-center gap-x-3">
          <span>
            {stakeholdersMessages.notAStakeholder(text)} {stakeholdersMessages.addStakeholderFirst}
          </span>
          <Link
            href={`/projects/${projectId}/stakeholders`}
            className="inline-flex min-h-control items-center font-medium text-accent"
          >
            {stakeholdersMessages.viewStakeholders}
          </Link>
        </div>
      ),
    [projectId, canAdd, selected],
  );
  return (
    <div data-testid="stakeholder-picks" className="flex flex-col gap-1.5" onFocus={team.load}>
      {selected.length + adding.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-line rounded-md border border-line bg-surface p-0">
          {selected.map((s) => (
            <li key={s.id} className="flex min-h-control items-center gap-2 pl-3 text-sm text-ink">
              <input type="hidden" name={inputName} value={s.id} />
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {disabled ? null : (
                <IconButton label={removeLabel(s.name)} onClick={() => onRemove(s.id)}>
                  <path d="M4 4l8 8M12 4l-8 8" />
                </IconButton>
              )}
            </li>
          ))}
          {/* The member's own value is one no save accepts, so none runs without them. */}
          {memberChoices(adding).map((member) => (
            <li
              key={member.value}
              aria-busy="true"
              className="flex min-h-control items-center gap-2 px-3 text-sm text-ink-muted"
            >
              <input type="hidden" name={inputName} value={member.value} />
              <span className="min-w-0 flex-1 truncate">{member.label}</span>
              <Spinner />
            </li>
          ))}
        </ul>
      ) : disabled ? (
        <p className="m-0 text-sm text-ink-muted">{emptyPlaceholder}</p>
      ) : null}
      {disabled ? null : (
        <Combobox
          options={choices}
          placeholder={
            choices.length === 0 ? emptyPlaceholder : stakeholdersMessages.picker.placeholder
          }
          autoFocus={autoFocus}
          noMatch={noMatch}
          addNew={quick.addNew}
          onPick={add}
        />
      )}
      <PickFailure message={failure} />
      {quick.draft === null ? null : (
        <StakeholderQuickCreate
          projectId={projectId}
          typed={quick.draft}
          onCancel={quick.close}
          onCreated={(option) => {
            onAdd(option);
            quick.close();
          }}
        />
      )}
    </div>
  );
}

/**
 * The single-choice stakeholder picker (a meeting action's person
 * responsible): the shared Combobox over the given stakeholders. The picked
 * id submits under `name`; clearing the text submits "" (nobody).
 */
export function StakeholderSelect({
  name,
  options,
  defaultValue,
  onSelect,
  freeTextName,
  defaultFreeText,
  projectId,
  canAdd = false,
  placeholder,
  personIdName,
}: {
  name: string;
  options: StakeholderOption[];
  defaultValue: number | null;
  onSelect?: (option: ComboboxOption | null) => void;
  /** Submit a name that matches no stakeholder under this field (see Combobox). */
  freeTextName?: string;
  defaultFreeText?: string;
  projectId?: number;
  /** The viewer may create stakeholders (stakeholders:create); needs `projectId`. */
  canAdd?: boolean;
  /** What the empty box says. Give `projectId` only to someone who may change the record. */
  placeholder?: string;
  /** Offer the directory too, for a typed-name field that keeps who the name is. */
  personIdName?: string;
}) {
  const quick = useStakeholderQuickCreate(canAdd && projectId != null);
  const [created, setCreated] = useState<StakeholderOption[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const team = useTeamCandidates(projectId);
  const [failure, setFailure] = useState<string | null>(null);
  const { people } = usePeople(undefined, personIdName !== undefined);
  const [replacement, setReplacement] = useState<ComboboxOption | null>(null);
  const choices = useMemo<ComboboxOption[]>(() => {
    const stakeholders = withMade(withMade(options, team.made), created);
    return [
      ...stakeholders.map((o) => ({ value: String(o.stakeholderId), label: o.name })),
      ...memberChoices(team.candidates),
      ...directoryChoices(people ?? [], [
        ...stakeholders.map((o) => o.name),
        ...team.candidates.map((c) => c.name),
      ]),
    ];
  }, [options, created, team.made, team.candidates, people]);
  const [picks] = useState(createMemberPick);
  // Renewed on each render: an answer arrives after later ones, whose onSelect holds newer state.
  useEffect(
    () =>
      picks.listen({
        ensure: team.ensure,
        heard: (choice) => onSelect?.(choice),
        made: setReplacement,
        failed: setFailure,
      }),
    [picks, team.ensure, onSelect],
  );
  const select = (choice: ComboboxOption | null) => {
    setFailure(null);
    void picks.pick(choice, choice ? memberOf(team.candidates, choice.value) : undefined);
  };
  return (
    <div className="flex flex-col gap-1.5" onFocus={team.load}>
      <Combobox
        key={picked ?? "start"}
        name={name}
        placeholder={placeholder}
        options={choices}
        defaultValue={picked ?? (defaultValue == null ? "" : String(defaultValue))}
        onSelect={select}
        freeTextName={freeTextName}
        defaultFreeText={picked ? undefined : defaultFreeText}
        replacement={replacement}
        addNew={quick.addNew}
        personIdName={personIdName}
        ambiguousNote={personIdName === undefined ? undefined : peopleMessages.picker.twoNamed}
      />
      <PickFailure message={failure} />
      {quick.draft === null || projectId == null ? null : (
        <StakeholderQuickCreate
          projectId={projectId}
          typed={quick.draft}
          onCancel={quick.close}
          onCreated={(option) => {
            const value = String(option.stakeholderId);
            setCreated((c) => [...c, option]);
            setReplacement(null);
            setPicked(value);
            select({ value, label: option.name });
            quick.close();
          }}
        />
      )}
    </div>
  );
}
