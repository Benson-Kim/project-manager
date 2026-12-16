"use client";

import { useMemo } from "react";
import { useCanAddProject } from "@/components/ui/form/add-rights";
import {
  AddingCombobox,
  type AddDialogProps,
  type AddNew,
} from "@/components/ui/form/adding-combobox";
import type { ComboboxOption } from "@/components/ui/form/combobox";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input } from "@/components/ui/form/inputs";
import { QuickAddDialog } from "@/components/ui/form/quick-add-dialog";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { createProjectAction } from "../actions";
import type { ProjectOption, ProjectPicker } from "../project-options";

const P = projectsMessages;

const ADD_PROJECT: AddNew = {
  label: P.addNew,
  dialog: (props) => <NewProjectDialog {...props} />,
};

/** Pick a project, or add one on the spot when the viewer may create projects. */
export function ProjectCombobox({
  name,
  projects,
  defaultValue,
  emptyLabel,
  onSelect,
}: {
  name: string;
  projects: readonly ProjectOption[];
  defaultValue: string;
  /** Offers no project at all, under this wording. */
  emptyLabel?: string;
  onSelect?: (option: ComboboxOption | null) => void;
}) {
  const canAdd = useCanAddProject();
  return (
    <AddingCombobox
      name={name}
      defaultValue={defaultValue}
      options={[
        ...(emptyLabel === undefined ? [] : [{ value: "", label: emptyLabel }]),
        ...projects.map((p) => ({ value: String(p.id), label: p.name })),
      ]}
      onSelect={onSelect}
      add={canAdd ? ADD_PROJECT : undefined}
    />
  );
}

/** A list's Project column, with "Add a project" in its select when the viewer may create one. */
export function useAddingProjects<T extends ProjectPicker | undefined>(
  projects: T,
): T & { addNew?: AddNew } {
  const canAdd = useCanAddProject();
  return useMemo(
    () =>
      (projects && canAdd ? { ...projects, addNew: ADD_PROJECT } : projects) as T & {
        addNew?: AddNew;
      },
    [projects, canAdd],
  );
}

/** A project's name and dates; everything else is filled in later on its own page. */
function NewProjectDialog({ name, onCreated, onClose }: AddDialogProps) {
  return (
    <QuickAddDialog
      title={P.newProject}
      testId="project"
      save={(text) =>
        createProjectAction({
          projectName: text("projectName"),
          startDate: text("startDate"),
          endDate: text("endDate"),
        })
      }
      savedText={(project) => P.added(project.ProjectName)}
      onSaved={(project) =>
        onCreated({ value: String(project.ProjectId), label: project.ProjectName })
      }
      onClose={onClose}
    >
      {(errors) => (
        <>
          <Field label={P.name} name="projectName" errors={errors.projectName}>
            <Input name="projectName" required maxLength={255} defaultValue={name} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={P.startDate} name="startDate" errors={errors.startDate}>
              <DatePicker name="startDate" />
            </Field>
            <Field label={P.endDate} name="endDate" errors={errors.endDate}>
              <DatePicker name="endDate" />
            </Field>
          </div>
        </>
      )}
    </QuickAddDialog>
  );
}
