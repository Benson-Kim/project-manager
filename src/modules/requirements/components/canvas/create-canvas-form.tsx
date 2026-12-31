"use client";

import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { useCanAddDeliverable } from "@/components/ui/form/add-rights";
import { DeliverableCombobox } from "@/components/ui/form/deliverable-combobox";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { firstError } from "@/lib/action-error";
import { createCanvasAction, updateCanvasAction } from "../../actions";
import { CANVAS_NAME_MAX, type CanvasSummary } from "../../schemas/canvas";
import { notifySaved } from "@/lib/cross-window";
import { mayRefill } from "@/lib/edit-row-version";
import { useFollowedRowVer } from "@/lib/use-edit-row-version";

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
  const canAdd = useCanAddDeliverable(projectId);
  const stored = {
    name: canvas?.Name ?? "",
    wbsId: canvas ? canvas.KeyDeliverableId : defaultWbsId,
  };
  const [name, setName] = useState(stored.name);
  const [wbsId, setWbsId] = useState(stored.wbsId);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useSingleSave();

  const rowVer = useFollowedRowVer(
    canvas?.RowVer,
    [canvas?.RequirementCanvasId, canvas?.Name ?? "", canvas?.KeyDeliverableId ?? defaultWbsId],
    [canvas?.RequirementCanvasId, name.trim(), wbsId],
  );

  const serverKey = `${canvas?.RequirementCanvasId ?? "new"}:${canvas?.RowVer ?? 0}:${stored.name}:${stored.wbsId ?? ""}`;
  const [filled, setFilled] = useState({ key: serverKey, ...stored });
  if (
    filled.key !== serverKey &&
    mayRefill(
      [filled.name.trim(), filled.wbsId],
      [stored.name.trim(), stored.wbsId],
      [name.trim(), wbsId],
    )
  ) {
    setFilled({ key: serverKey, ...stored });
    setName(stored.name);
    setWbsId(stored.wbsId);
    setError(null);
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
            rowVer,
          });
          if (!result.ok) return setError(firstError(result.error));
          onSaved?.();
          router.refresh();
          notifySaved();
          return;
        }
        const result = await createCanvasAction({ projectId, name, keyDeliverableId: wbsId });
        if (!result.ok) return setError(firstError(result.error));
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
            setError(null);
          }}
        />
      </Field>
      {deliverableOptions.length > 0 || canAdd ? (
        <Field label={M.wbsLabel} name="keyDeliverableId">
          <DeliverableCombobox
            key={filled.wbsId ?? "none"}
            projectId={projectId}
            name="keyDeliverableId"
            defaultValue={String(wbsId ?? "")}
            emptyLabel={M.unfiled}
            options={deliverableOptions.map((o) => ({ value: String(o.id), label: o.label }))}
            onSelect={(option) => {
              setWbsId(option?.value ? Number(option.value) : null);
            }}
          />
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
