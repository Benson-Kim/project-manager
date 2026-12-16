"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { firstError } from "@/lib/action-error";
import { createCanvasAction, updateCanvasAction } from "../../actions";
import { CANVAS_NAME_MAX, type CanvasSummary } from "../../schemas/canvas";
import { notifySaved } from "@/lib/cross-window";

const M = requirementsMessages.canvas;

export type WbsOption = { id: number; label: string };

/** Names a new canvas and files it under a WBS item, or with `canvas`, changes both on that one. */
export function CanvasForm({
  projectId,
  deliverableOptions,
  canvas,
  defaultWbsId = null,
  onSaved,
}: {
  projectId: number;
  deliverableOptions: readonly WbsOption[];
  canvas?: CanvasSummary;
  defaultWbsId?: number | null;
  /** Closes the dialog the form sits in; given, the form also shows Cancel. */
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(canvas?.Name ?? "");
  const [wbsId, setWbsId] = useState(canvas ? canvas.KeyDeliverableId : defaultWbsId);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const serverKey = `${canvas?.RequirementCanvasId ?? "new"}:${canvas?.RowVer ?? 0}:${canvas?.Name ?? ""}:${canvas?.KeyDeliverableId ?? defaultWbsId ?? ""}`;
  const [fromServerKey, setFromServerKey] = useState(serverKey);
  if (fromServerKey !== serverKey) {
    setFromServerKey(serverKey);
    if (!dirty) {
      setName(canvas?.Name ?? "");
      setWbsId(canvas ? canvas.KeyDeliverableId : defaultWbsId);
      setError(null);
    }
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      try {
        if (canvas) {
          const result = await updateCanvasAction({
            canvasId: canvas.RequirementCanvasId,
            name,
            keyDeliverableId: wbsId,
            rowVer: canvas.RowVer,
          });
          if (!result.ok) return setError(firstError(result.error));
          setDirty(false);
          onSaved?.();
          router.refresh();
          notifySaved();
          return;
        }
        const result = await createCanvasAction({ projectId, name, keyDeliverableId: wbsId });
        if (!result.ok) return setError(firstError(result.error));
        setDirty(false);
        onSaved?.();
        router.push(`?canvas=${result.data.RequirementCanvasId}`);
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
          data-testid="canvas-create-name"
          value={name}
          maxLength={CANVAS_NAME_MAX}
          required
          onChange={(event) => {
            setName(event.target.value);
            setDirty(true);
            setError(null);
          }}
        />
      </Field>
      {deliverableOptions.length > 0 ? (
        <Field label={M.wbsLabel} name="keyDeliverableId">
          <Select
            name="keyDeliverableId"
            data-testid="canvas-create-wbs"
            value={wbsId ?? ""}
            onChange={(event) => {
              setWbsId(event.target.value ? Number(event.target.value) : null);
              setDirty(true);
            }}
          >
            <option value="">{M.unfiled}</option>
            {deliverableOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <DialogActions onCancel={onSaved}>
        <Button type="submit" pending={pending} data-testid="canvas-create">
          {canvas ? actionsMessages.save : M.create}
        </Button>
      </DialogActions>
    </form>
  );
}
