"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import {
  actions as actionsMessages,
  errors as errorsMessages,
  feedback as feedbackMessages,
} from "@/lib/messages/common";
import { notifySaved } from "@/lib/cross-window";

interface ChoiceSettingProps {
  testId: string;
  label: string;
  name: string;
  value: number;
  options: readonly number[];
  optionLabel: (option: number) => string;
  save: (value: number) => Promise<ActionResult<unknown>>;
}

/** One of the user's own settings: a fixed list of numbers, saved on its own. */
export function ChoiceSetting({
  testId,
  label,
  name,
  value,
  options,
  optionLabel,
  save,
}: ChoiceSettingProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [choice, setChoice] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      data-testid={testId}
      className="flex max-w-sm flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        start(async () => {
          try {
            const result = await save(choice);
            if (!result.ok) {
              setError(result.error.message);
              return;
            }
            toast({ variant: "success", title: feedbackMessages.saved });
            router.refresh();
            notifySaved();
          } catch {
            setError(errorsMessages.INTERNAL);
          }
        });
      }}
    >
      <ErrorSummary message={error} />
      <Field label={label} name={name}>
        <Select
          value={choice}
          disabled={pending}
          onChange={(event) => setChoice(Number(event.target.value))}
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {optionLabel(option)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="flex justify-end">
        <Button type="submit" pending={pending} disabled={choice === value}>
          {actionsMessages.save}
        </Button>
      </div>
    </form>
  );
}
