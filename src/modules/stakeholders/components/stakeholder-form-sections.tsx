"use client";

import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { SectionHeading } from "@/components/ui/form/section-heading";
import { stakeholders } from "@/lib/messages/projects";
import { STANCES } from "../matrix";
import type { TeamCandidateDetails } from "../repository/stakeholder-options";
import type { StakeholderRow } from "../schemas/stakeholder";

export function StakeholderFormSections({
  stakeholder,
  canEdit,
  errors,
  prefill,
}: {
  stakeholder: StakeholderRow | null;
  canEdit: boolean;
  errors: Record<string, string[]>;
  prefill?: TeamCandidateDetails | null;
}) {
  return (
    <fieldset disabled={!canEdit} className="flex flex-col gap-5">
      <section aria-labelledby="stakeholder-details-heading" className="flex flex-col gap-4">
        <SectionHeading id="stakeholder-details-heading">
          {stakeholders.detailsSection}
        </SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={stakeholders.firstName} name="firstName" errors={errors.firstName}>
            <Input
              name="firstName"
              defaultValue={stakeholder?.FirstName ?? prefill?.firstName ?? ""}
            />
          </Field>
          <Field label={stakeholders.lastName} name="lastName" errors={errors.lastName}>
            <Input
              name="lastName"
              defaultValue={stakeholder?.LastName ?? prefill?.lastName ?? ""}
            />
          </Field>
        </div>
        <Field
          label={stakeholders.departmentOrganization}
          name="departmentOrganization"
          errors={errors.departmentOrganization}
        >
          <Input
            name="departmentOrganization"
            defaultValue={
              stakeholder?.DepartmentOrganization ?? prefill?.departmentOrganization ?? ""
            }
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={stakeholders.projectRole} name="projectRole" errors={errors.projectRole}>
            <Input name="projectRole" defaultValue={stakeholder?.ProjectRole ?? ""} />
          </Field>
          <Field label={stakeholders.orgTitle} name="orgTitle" errors={errors.orgTitle}>
            <Input
              name="orgTitle"
              defaultValue={stakeholder?.OrgTitle ?? prefill?.orgTitle ?? ""}
            />
          </Field>
        </div>
        <Field
          label={stakeholders.roleDescription}
          name="roleDescription"
          errors={errors.roleDescription}
        >
          <Input name="roleDescription" defaultValue={stakeholder?.RoleDescription ?? ""} />
        </Field>
      </section>

      <section aria-labelledby="stakeholder-contact-heading" className="flex flex-col gap-4">
        <SectionHeading id="stakeholder-contact-heading">
          {stakeholders.contactSection}
        </SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={stakeholders.phoneNumber} name="phoneNumber" errors={errors.phoneNumber}>
            <Input
              name="phoneNumber"
              spellCheck={false}
              defaultValue={stakeholder?.PhoneNumber ?? ""}
            />
          </Field>
          <Field label={stakeholders.phoneExt} name="phoneExt" errors={errors.phoneExt}>
            <Input name="phoneExt" spellCheck={false} defaultValue={stakeholder?.PhoneExt ?? ""} />
          </Field>
          <Field label={stakeholders.mobile} name="mobile" errors={errors.mobile}>
            <Input name="mobile" spellCheck={false} defaultValue={stakeholder?.Mobile ?? ""} />
          </Field>
          <Field label={stakeholders.emailAddress} name="emailAddress" errors={errors.emailAddress}>
            <Input
              name="emailAddress"
              inputMode="email"
              spellCheck={false}
              defaultValue={stakeholder?.EmailAddress ?? prefill?.emailAddress ?? ""}
            />
          </Field>
        </div>
        <Field
          label={stakeholders.physicalLocation}
          name="physicalLocation"
          errors={errors.physicalLocation}
        >
          <Input name="physicalLocation" defaultValue={stakeholder?.PhysicalLocation ?? ""} />
        </Field>
      </section>

      <section aria-labelledby="stakeholder-engagement-heading" className="flex flex-col gap-4">
        <SectionHeading id="stakeholder-engagement-heading">
          {stakeholders.engagementSection}
        </SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={stakeholders.communicationPreference}
            name="communicationPreference"
            errors={errors.communicationPreference}
          >
            <ListSelect
              list="stakeholder.communication-preference"
              current={stakeholder?.CommunicationPreference}
              name="communicationPreference"
              defaultValue={stakeholder?.CommunicationPreference ?? ""}
            >
              <option value="">{stakeholders.none}</option>
            </ListSelect>
          </Field>
          <Field
            label={stakeholders.engagementLevel}
            name="engagementLevel"
            errors={errors.engagementLevel}
          >
            <ListSelect
              list="stakeholder.engagement-level"
              current={stakeholder?.EngagementLevel}
              name="engagementLevel"
              defaultValue={stakeholder?.EngagementLevel ?? ""}
            >
              <option value="">{stakeholders.none}</option>
            </ListSelect>
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label={stakeholders.power} name="power" errors={errors.power}>
            <Input
              name="power"
              type="number"
              inputMode="numeric"
              min={0}
              max={100}
              step={1}
              defaultValue={stakeholder?.Power ?? ""}
            />
          </Field>
          <Field label={stakeholders.interest} name="interest" errors={errors.interest}>
            <Input
              name="interest"
              type="number"
              inputMode="numeric"
              min={0}
              max={100}
              step={1}
              defaultValue={stakeholder?.Interest ?? ""}
            />
          </Field>
          <Field label={stakeholders.stance} name="stance" errors={errors.stance}>
            <Select name="stance" defaultValue={stakeholder?.Stance ?? ""}>
              <option value="">{stakeholders.none}</option>
              {STANCES.map((s) => (
                <option key={s} value={s}>
                  {stakeholders.stances[s]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field
          label={stakeholders.additionalNotes}
          name="additionalNotes"
          errors={errors.additionalNotes}
        >
          <Textarea name="additionalNotes" defaultValue={stakeholder?.AdditionalNotes ?? ""} />
        </Field>
      </section>

      <section aria-labelledby="stakeholder-communication-heading" className="flex flex-col gap-4">
        <SectionHeading id="stakeholder-communication-heading">
          {stakeholders.communicationSection}
        </SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={stakeholders.communicationPurpose}
            name="communicationPurpose"
            errors={errors.communicationPurpose}
          >
            <ListSelect
              list="stakeholder.communication-purpose"
              current={stakeholder?.CommunicationPurpose}
              name="communicationPurpose"
              defaultValue={stakeholder?.CommunicationPurpose ?? ""}
            >
              <option value="">{stakeholders.none}</option>
            </ListSelect>
          </Field>
          <Field
            label={stakeholders.communicationFrequency}
            name="communicationFrequency"
            errors={errors.communicationFrequency}
          >
            <ListSelect
              list="stakeholder.communication-frequency"
              current={stakeholder?.CommunicationFrequency}
              name="communicationFrequency"
              defaultValue={stakeholder?.CommunicationFrequency ?? ""}
            >
              <option value="">{stakeholders.none}</option>
            </ListSelect>
          </Field>
        </div>
        <Field
          label={stakeholders.keyMessageStrategy}
          name="keyMessageStrategy"
          errors={errors.keyMessageStrategy}
        >
          <Textarea
            name="keyMessageStrategy"
            defaultValue={stakeholder?.KeyMessageStrategy ?? ""}
          />
        </Field>
      </section>
    </fieldset>
  );
}
