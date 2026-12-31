"use client";

import { StakeholderSelect } from "@/modules/stakeholders/components/stakeholder-picker";
import type { PickerOption } from "./picker-option";

/** A stakeholder picker over a form that keeps its values as strings. */
export function StakeholderField({
  name,
  projectId,
  value,
  options,
  emptyLabel,
  onChange,
}: {
  name: string;
  projectId: number;
  value: string;
  options: PickerOption[];
  emptyLabel: string;
  onChange: (value: string) => void;
}) {
  return (
    <StakeholderSelect
      name={name}
      projectId={projectId}
      placeholder={emptyLabel}
      options={options.map((o) => ({ stakeholderId: o.id, name: o.label }))}
      defaultValue={value === "" ? null : Number(value)}
      onSelect={(choice) => onChange(choice?.value ?? "")}
    />
  );
}
