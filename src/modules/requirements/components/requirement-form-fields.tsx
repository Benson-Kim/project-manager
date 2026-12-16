"use client";

import { Field } from "@/components/ui/form/field";
import { Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/form/multi-select";
import { requirements } from "@/lib/messages/wbs";
import { DeliverableMultiSelect } from "@/components/ui/form/deliverable-combobox";
import { allowedUpstreamTypes, allowsLink, type LinkRule } from "../schemas/link-rules";
import type { RequirementRow } from "../schemas/requirement";
import { canBeMet, isTest, typeLabel, type RequirementType } from "../schemas/requirement-types";
import { coverageText, parentText, refsText, typeBlockedReason } from "./register-model";

const M = requirements;

export function RequirementFormFields({
  requirement,
  projectId,
  initialParent,
  type,
  offeredTypes,
  linkChoices,
  linkRules,
  validates,
  deliverables,
  deliverableOptions,
  canEdit,
  errors,
  onTypeChange,
  onAddValidates,
  onRemoveValidates,
  onAddDeliverable,
  onRemoveDeliverable,
}: {
  requirement: RequirementRow | null;
  projectId: number;
  initialParent: RequirementRow | null;
  type: RequirementType;
  offeredTypes: readonly RequirementType[];
  linkChoices: MultiSelectOption[];
  linkRules: readonly LinkRule[];
  validates: MultiSelectOption[];
  deliverables: MultiSelectOption[];
  deliverableOptions: MultiSelectOption[];
  canEdit: boolean;
  errors: Record<string, string[]>;
  onTypeChange: (next: RequirementType) => void;
  onAddValidates: (option: MultiSelectOption) => void;
  onRemoveValidates: (id: number) => void;
  onAddDeliverable: (option: MultiSelectOption) => void;
  onRemoveDeliverable: (id: number) => void;
}) {
  const test = isTest(type);
  const typeBlocked = requirement ? typeBlockedReason(requirement) : null;
  const inheritsType = initialParent !== null || (requirement?.Depth ?? 0) > 0;
  const parentLine = requirement ? parentText(requirement) : null;

  return (
    <>
      <fieldset disabled={!canEdit} className="flex flex-col gap-5">
        {initialParent ? (
          <p className="text-sm text-ink-muted" data-testid="requirement-parent">
            {M.subRequirementOf(initialParent.Ref)}
          </p>
        ) : null}
        {parentLine ? (
          <p className="text-sm text-ink-muted" data-testid="requirement-parent">
            {parentLine}
          </p>
        ) : null}

        <Field label={M.type} name="requirementType" errors={errors.requirementType}>
          {inheritsType || typeBlocked ? (
            <>
              <input type="hidden" name="requirementType" value={type} />
              <p className="text-sm text-ink" data-testid="requirement-type-fixed">
                {M.typeWithCode(typeLabel(type), type)}
              </p>
              <p className="text-sm text-ink-muted">{typeBlocked ?? M.typeIsParents}</p>
            </>
          ) : (
            <Select
              name="requirementType"
              value={type}
              onChange={(e) => onTypeChange(e.target.value as RequirementType)}
            >
              {offeredTypes.map((option) => (
                <option key={option} value={option}>
                  {M.typeWithCode(typeLabel(option), option)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field label={M.requirement} name="requirement" errors={errors.requirement}>
          <Textarea name="requirement" rows={4} defaultValue={requirement?.Requirement ?? ""} />
        </Field>

        {canBeMet(type) ? (
          <Switch
            name="isMet"
            label={test ? M.passed : M.met}
            defaultChecked={requirement?.IsMet ?? false}
          />
        ) : null}
        {!requirement && allowedUpstreamTypes(linkRules, type).length > 0 ? (
          <Field label={M.validates} name="validatesIds[]">
            <MultiSelect
              options={linkChoices}
              selected={validates}
              disabled={!canEdit}
              inputName="validatesIds[]"
              removeLabel={M.removeChip}
              emptyPlaceholder={test ? M.noSolutions : M.noNeeds}
              onAdd={onAddValidates}
              onRemove={onRemoveValidates}
            />
          </Field>
        ) : null}
        {allowsLink(linkRules, type, "WBS") ? (
          <>
            <input type="hidden" name="deliverablesSet" value="1" />
            <Field label={M.deliverables} name="deliverableIds[]">
              <DeliverableMultiSelect
                projectId={requirement?.ProjectId ?? projectId}
                options={deliverableOptions}
                selected={deliverables}
                disabled={!canEdit}
                inputName="deliverableIds[]"
                removeLabel={M.removeChip}
                emptyPlaceholder={M.noDeliverables}
                onAdd={onAddDeliverable}
                onRemove={onRemoveDeliverable}
              />
            </Field>
          </>
        ) : null}
      </fieldset>

      {requirement && !isTest(requirement.RequirementType) ? (
        <dl className="flex flex-col gap-1">
          <dt className="text-sm text-ink leading-6">{M.validatedBy}</dt>
          <dd className="text-sm text-ink-muted" data-testid="requirement-validated-by">
            {refsText(requirement.ValidatedBy)}
          </dd>
          <dt className="text-sm text-ink leading-6">{M.coverage}</dt>
          <dd className="text-sm text-ink-muted" data-testid="requirement-coverage">
            {coverageText(requirement)}
          </dd>
        </dl>
      ) : null}
    </>
  );
}
