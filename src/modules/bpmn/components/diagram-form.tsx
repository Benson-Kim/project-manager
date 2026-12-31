"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { Button } from "@/components/ui/button";
import { DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { bpmn as bpmnMessages } from "@/lib/messages/diagrams";
import { firstError } from "@/lib/action-error";
import { createDiagramAction, renameDiagramAction } from "../actions";
import { DIAGRAM_NAME_MAX } from "../model/diagram";
import { renameFromOpened } from "@/components/shell/rename-from-opened";
import type { WithRowVer } from "@/components/shell/use-drawing-save";
import { notifySaved } from "@/lib/cross-window";

const M = bpmnMessages;

/** Names a new diagram, or with `rename`, renames the open one between the editor's saves. */
export function DiagramForm({
  projectId,
  rename,
  onDone,
}: {
  projectId: number;
  rename?: {
    diagramId: number;
    name: string;
    rowVer: number;
    withRowVer: WithRowVer;
  };
  /** Closes the dialog the form sits in; given, the form also shows Cancel. */
  onDone?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(rename?.name ?? "");
  const [opened] = useState(() => ({ name: rename?.name ?? "", rowVer: rename?.rowVer ?? 0 }));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useSingleSave();

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      try {
        if (rename) {
          const result = await renameFromOpened(opened, rename.name, rename.withRowVer, (rowVer) =>
            renameDiagramAction({
              diagramId: rename.diagramId,
              name,
              rowVer,
            }),
          );
          if (!result.ok) return setError(firstError(result.error));
          onDone?.();
          return;
        }
        const result = await createDiagramAction({ projectId, name });
        if (!result.ok) return setError(firstError(result.error));
        notifySaved();
        onDone?.();
        router.push(`?diagram=${result.data.BpmnDiagramId}`);
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 text-left">
      <Field label={M.nameLabel} name="name" errors={error ? [error] : undefined}>
        <Input
          name="name"
          data-testid="bpmn-diagram-name"
          value={name}
          maxLength={DIAGRAM_NAME_MAX}
          required
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </Field>
      <DialogActions onCancel={onDone}>
        <Button type="submit" pending={pending} data-testid="bpmn-diagram-save">
          {rename ? actionsMessages.save : M.create}
        </Button>
      </DialogActions>
    </form>
  );
}
