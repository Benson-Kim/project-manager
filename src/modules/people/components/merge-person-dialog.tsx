"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages } from "@/lib/messages/common";
import { people as peopleMessages } from "@/lib/messages/projects";
import { mergePeopleAction } from "../actions";
import type { Person } from "../schemas/person";

const P = peopleMessages;

/**
 * Folding a duplicate into the person to keep. The confirmation names both, and says what happens
 * to the one that goes; the proc moves every link and refuses when both sit on one project's
 * stakeholder list.
 */
export function MergePersonDialog({
  source,
  people,
  onClose,
}: {
  source: Person;
  people: readonly Person[];
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, start] = useTransition();
  const [targetId, setTargetId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const targets = useMemo(
    () => people.filter((p) => p.personId !== source.personId && p.isActive),
    [people, source.personId],
  );
  const target = targets.find((p) => String(p.personId) === targetId) ?? null;

  const merge = () => {
    if (!target) {
      setError(P.mergePick);
      return;
    }
    setError(null);
    start(async () => {
      try {
        const result = await mergePeopleAction({
          sourcePersonId: source.personId,
          targetPersonId: target.personId,
          rowVer: source.rowVer,
        });
        if (result.ok) {
          toast({ variant: "success", title: P.mergeDone });
          announce(P.mergeDone);
          notifySaved();
          router.refresh();
          onClose();
        } else setError(result.error.message);
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={P.mergeTitle(source.displayName)}
      body={target ? P.mergeBody(source.displayName, target.displayName) : P.mergePick}
      confirmLabel={P.merge}
      onConfirm={merge}
      pending={pending}
    >
      <ErrorSummary message={error} />
      <Field label={P.mergeKeep} name="mergeTarget">
        <Select
          value={targetId}
          disabled={pending}
          data-testid="merge-target"
          onChange={(event) => setTargetId(event.target.value)}
        >
          <option value="">{P.mergePick}</option>
          {targets.map((p) => (
            <option key={p.personId} value={p.personId}>
              {p.email ? `${p.displayName} · ${p.email}` : p.displayName}
            </option>
          ))}
        </Select>
      </Field>
    </ConfirmDialog>
  );
}
