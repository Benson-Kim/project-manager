"use client";

import { useEffect, useState } from "react";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import {
  assignments as assignmentsMessages,
  people as peopleMessages,
  stakeholders as stakeholdersMessages,
} from "@/lib/messages/projects";
import { assignedEntity } from "@/modules/assignments/schemas/assignment";
import { getStakeholderUsageAction } from "../actions";
import type { StakeholderOption } from "../repository/stakeholder-options";
import type { StakeholderUsage } from "../schemas/stakeholder";
import { memberChoices, memberOf, withMade } from "../team-choices";
import { useTeamCandidates } from "./use-team-candidates";

const S = peopleMessages.stakeholderDelete;

const entityLabel = (name: string) => {
  const entity = assignedEntity(name);
  return entity ? assignmentsMessages.entities[entity] : name.replace(/^app\./i, "");
};

/** What deleting a stakeholder would leave behind, and who takes it: null until it has been read. */
export interface DeleteUsageState {
  total: number | null;
  reassignTo: number | null;
}

/**
 * Inside the delete confirmation: where the stakeholder is still named, and a choice of who on the
 * project takes that work. The proc refuses to delete a named stakeholder without one, so the
 * confirmation asks for it before it is pressed rather than after.
 */
export function StakeholderDeleteUsage({
  stakeholderId,
  projectId,
  disabled,
  onChange,
}: {
  stakeholderId: number;
  projectId: number;
  disabled: boolean;
  onChange: (state: DeleteUsageState) => void;
}) {
  const [usage, setUsage] = useState<StakeholderUsage[] | null>(null);
  const [replacements, setReplacements] = useState<StakeholderOption[]>([]);
  const [reassignTo, setReassignTo] = useState("");

  const team = useTeamCandidates(projectId);
  const { load: loadTeam } = team;
  useEffect(() => void loadTeam(), [loadTeam]);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    onChange({ total: null, reassignTo: null });
    void getStakeholderUsageAction({ stakeholderId, projectId }).then((result) => {
      if (!live) return;
      const read = result.ok ? result.data.usage : [];
      setUsage(read);
      if (result.ok) setReplacements(result.data.replacements);
      onChange({ total: read.reduce((sum, row) => sum + row.usageCount, 0), reassignTo: null });
    });
    return () => {
      live = false;
    };
  }, [stakeholderId, projectId, onChange]);

  if (usage === null)
    return (
      <p className="text-sm text-ink-muted" role="status">
        {S.checking}
      </p>
    );
  if (usage.length === 0) return null;
  const total = usage.reduce((sum, row) => sum + row.usageCount, 0);

  const choose = async (value: string) => {
    const person = memberOf(team.candidates, value);
    setFailure(null);
    setReassignTo(value);
    if (!person) return onChange({ total, reassignTo: value === "" ? null : Number(value) });
    onChange({ total, reassignTo: null });
    const made = await team.ensure(person.personId);
    if (typeof made !== "object" || made === null) {
      setReassignTo("");
      setFailure(made ?? stakeholdersMessages.teamMemberNotAdded(person.name));
      return;
    }
    setReassignTo(String(made.stakeholderId));
    onChange({ total, reassignTo: made.stakeholderId });
  };

  return (
    <div className="flex flex-col gap-2" data-testid="stakeholder-usage">
      <p className="text-sm font-medium text-ink">{S.inUse(total)}</p>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-ink-muted">
        {usage.map((row) => (
          <li key={row.entityName}>{S.usage(entityLabel(row.entityName), row.usageCount)}</li>
        ))}
      </ul>
      <Field label={S.moveTo} name="reassignToStakeholderId">
        <Select
          value={reassignTo}
          disabled={disabled}
          data-testid="stakeholder-reassign"
          onChange={(event) => void choose(event.target.value)}
        >
          <option value="">{S.pickFirst}</option>
          {withMade(replacements, team.made)
            .filter((option) => option.stakeholderId !== stakeholderId)
            .map((option) => (
              <option key={option.stakeholderId} value={option.stakeholderId}>
                {option.name}
              </option>
            ))}
          {memberChoices(team.candidates).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      {failure === null ? null : (
        <p role="alert" className="m-0 text-sm text-danger">
          {failure}
        </p>
      )}
    </div>
  );
}
