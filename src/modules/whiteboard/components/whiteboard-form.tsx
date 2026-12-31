"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { Button } from "@/components/ui/button";
import { DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { askBeforeLeaving } from "@/components/ui/form/unsaved-guard";
import { notifySaved } from "@/lib/cross-window";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { whiteboard as whiteboardMessages } from "@/lib/messages/diagrams";
import { firstError } from "@/lib/action-error";
import { createWhiteboardAction, renameWhiteboardAction } from "../actions";
import { WHITEBOARD_NAME_MAX } from "../schemas/whiteboard";
import { renameFromOpened } from "@/components/shell/rename-from-opened";
import type { WithRowVer } from "@/components/shell/use-drawing-save";

const M = whiteboardMessages;

/** Names a new whiteboard, or with `rename`, renames the open one between the editor's saves. */
export function WhiteboardForm({
  projectId,
  rename,
  onDone,
}: {
  projectId: number | null;
  rename?: { whiteboardId: number; name: string; rowVer: number; withRowVer: WithRowVer };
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
            renameWhiteboardAction({ whiteboardId: rename.whiteboardId, name, rowVer }),
          );
          if (!result.ok) return setError(firstError(result.error));
          onDone?.();
          return;
        }
        const result = await createWhiteboardAction({ projectId, name });
        if (!result.ok) return setError(firstError(result.error));
        notifySaved();
        onDone?.();
        const href = `?board=${result.data.WhiteboardId}`;
        const open = () => router.push(href);
        if (!askBeforeLeaving(open, { href })) open();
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
          data-testid="whiteboard-name"
          value={name}
          maxLength={WHITEBOARD_NAME_MAX}
          required
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </Field>
      <DialogActions onCancel={onDone}>
        <Button type="submit" pending={pending} data-testid="whiteboard-save">
          {rename ? actionsMessages.save : M.create}
        </Button>
      </DialogActions>
    </form>
  );
}
