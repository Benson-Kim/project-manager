"use client";

import { useEffect, useState } from "react";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import {
  assignments as assignmentsMessages,
  people as peopleMessages,
} from "@/lib/messages/projects";
import { assignedEntity } from "@/modules/assignments/schemas/assignment";
import { getStakeholderUsageAction } from "../actions";
import type { StakeholderOption } from "../repository/stakeholder-options";
import type { StakeholderUsage } from "../schemas/stakeholder";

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
          onChange={(event) => {
            setReassignTo(event.target.value);
            onChange({
              total,
              reassignTo: event.target.value === "" ? null : Number(event.target.value),
            });
          }}
        >
          <option value="">{S.pickFirst}</option>
          {replacements.map((option) => (
            <option key={option.stakeholderId} value={option.stakeholderId}>
              {option.name}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
