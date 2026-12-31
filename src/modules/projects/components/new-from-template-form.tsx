"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input, Select } from "@/components/ui/form/inputs";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages } from "@/lib/messages/common";
import { projectTemplates as projectTemplatesMessages } from "@/lib/messages/projects";
import { cloneProjectAction } from "../actions";
import {
  CLONE_INCLUDE_KEYS,
  cloneProjectFormSchema,
  includeField,
  type CloneSource,
} from "../schemas/project-template";

const T = projectTemplatesMessages;

/**
 * "New from template": a source project, a name, a start date and what to copy. Nothing but the
 * charter is copied unless ticked; on success the new project opens.
 */
export function NewFromTemplateForm({
  sources,
  initialSourceId,
  today,
}: {
  sources: readonly CloneSource[];
  initialSourceId: number | null;
  today: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const form = useZodForm(cloneProjectFormSchema);
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, startTransition] = useSingleSave(() => setSummary(errorsMessages.notReached));
  const templates = sources.filter((s) => s.isTemplate);
  const others = sources.filter((s) => !s.isTemplate);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const parsed = cloneProjectFormSchema.safeParse(Object.fromEntries(new FormData(target)));
    if (!parsed.success) {
      form.validate(target);
      setSummary(errorsMessages.VALIDATION);
      return;
    }
    setSummary(null);
    startTransition(async () => {
      const result = await cloneProjectAction(parsed.data);
      if (!result.ok) {
        form.applyResult(result);
        setSummary(result.error.message);
        return;
      }
      notifySaved();
      toast({ variant: "success", title: T.created });
      router.push(`/projects/${result.data.NewProjectId}`);
    });
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      onBlur={form.onBlur}
      data-testid="new-from-template"
      className="flex flex-col gap-5 pb-8"
    >
      <p className="text-sm text-ink-muted">{T.intro}</p>
      <ErrorSummary message={summary} />
      <fieldset disabled={pending} className="flex min-w-0 flex-col gap-5">
        <Field label={T.source} name="sourceProjectId" errors={form.errors.sourceProjectId}>
          <Select name="sourceProjectId" defaultValue={String(initialSourceId ?? "")}>
            <option value="">{T.sourceRequired}</option>
            {templates.length ? (
              <optgroup label={T.templatesGroup}>
                {templates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {others.length ? (
              <optgroup label={T.otherGroup}>
                {others.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </Select>
        </Field>
        {templates.length ? null : <p className="-mt-3 text-sm text-ink-muted">{T.noTemplates}</p>}
        <Field label={T.name} name="name" errors={form.errors.name}>
          <Input name="name" maxLength={255} autoComplete="off" />
        </Field>
        <Field label={T.startDate} name="startDate" errors={form.errors.startDate}>
          <DatePicker name="startDate" defaultValue={today} />
        </Field>
        <p className="-mt-3 text-sm text-ink-muted">{T.startDateHint}</p>
        <fieldset className="flex flex-col gap-3" aria-describedby="clone-include-hint">
          <legend className="text-sm font-medium text-ink">{T.includeHeading}</legend>
          <p id="clone-include-hint" className="text-sm text-ink-muted">
            {T.includeHint}
          </p>
          <ul className="flex flex-col gap-2" data-testid="clone-include">
            {CLONE_INCLUDE_KEYS.map((key) => (
              <li key={key}>
                <label className="flex min-h-control items-start gap-3 text-sm">
                  <input type="checkbox" name={includeField(key)} className="mt-1 size-4" />
                  <span className="flex flex-col">
                    <span className="font-medium text-ink">{T.include[key].label}</span>
                    <span className="text-ink-muted">{T.include[key].hint}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <p className="text-sm text-ink-muted" data-testid="clone-never">
          <span className="font-medium text-ink">{T.neverHeading}</span> {T.never} {T.neverMore}
        </p>
        <p className="text-sm text-ink-muted">{T.managerNote}</p>
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button type="submit" pending={pending}>
          {T.create}
        </Button>
      </div>
    </form>
  );
}
