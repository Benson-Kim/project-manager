"use client";

import { useState } from "react";
import { conflictRecovery as M } from "@/lib/messages/common";
import { useAnnouncer } from "./announcer";
import { Button } from "./button";
import type { ButtonSize } from "./button-styles";
import {
  conflictChoices,
  downloadCopy,
  trySaveAsNew,
  type ConflictChoice,
  type ConflictRecovery,
} from "./conflict-recovery";
import { Dialog } from "./dialog";
import { useToast } from "./toast";

const LABELS: Record<ConflictChoice, string> = {
  download: M.download,
  saveAsNew: M.saveAsNew,
  discard: M.discard,
};

/**
 * The one answer to "someone else saved this first", for every form and editor that saves under a
 * version: download what you typed, save it as a new copy where the record can be created, or
 * discard it and load the newer version. Downloading keeps the dialog open, so the copy is safe
 * before anything is thrown away.
 */
export function ConflictDialog({
  open,
  onOpenChange,
  recovery,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recovery: ConflictRecovery;
}) {
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const { toast } = useToast();
  const { announce } = useAnnouncer();

  const run: Record<ConflictChoice, () => void> = {
    download: () => {
      downloadCopy(recovery.unsavedCopy());
      announce(M.downloaded);
    },
    saveAsNew: () => {
      if (!recovery.saveAsNew || saving) return;
      setSaving(true);
      setRefusal(null);
      void trySaveAsNew(recovery.saveAsNew, setProgress)
        .then((outcome) => {
          if (!outcome.ok) {
            setRefusal(outcome.message);
            return;
          }
          toast({ variant: "success", title: M.savedAsNew });
          announce(M.savedAsNew);
          onOpenChange(false);
        })
        .finally(() => {
          setSaving(false);
          setProgress(null);
        });
    },
    discard: () => {
      onOpenChange(false);
      if (recovery.discard) recovery.discard();
      else window.location.reload();
    },
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={M.title} description={M.body}>
      {refusal ? (
        <p role="alert" className="mb-3 text-sm text-danger" data-testid="conflict-refusal">
          {refusal}
        </p>
      ) : null}
      {progress ? (
        <p role="status" className="mb-3 text-sm text-ink-muted" data-testid="conflict-progress">
          {progress}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2" data-testid="conflict-dialog">
        {conflictChoices(recovery).map((choice) => (
          <Button
            key={choice}
            type="button"
            variant={choice === "discard" ? "destructive" : "secondary"}
            data-testid={`conflict-${choice}`}
            autoFocus={choice === "download"}
            pending={choice === "saveAsNew" && saving}
            disabled={saving && choice !== "saveAsNew"}
            onClick={run[choice]}
          >
            {LABELS[choice]}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}

/**
 * Where a refused save used to offer only a reload: a button that opens the choices again, and
 * the dialog itself, open as soon as the conflict is found.
 */
export function ConflictRecoveryButton({
  conflict,
  recovery,
  testId,
  size,
}: {
  conflict: boolean;
  recovery: ConflictRecovery;
  testId?: string;
  /** A toolbar's compact size; a form's own size when left out. */
  size?: ButtonSize;
}) {
  const [open, setOpen] = useState(false);
  const [shownFor, setShownFor] = useState(false);
  if (conflict !== shownFor) {
    setShownFor(conflict);
    setOpen(conflict);
  }
  if (!conflict) return null;
  return (
    <div className="flex">
      <Button
        type="button"
        size={size}
        variant="secondary"
        data-testid={testId ?? "conflict-resolve"}
        onClick={() => setOpen(true)}
      >
        {M.resolve}
      </Button>
      <ConflictDialog open={open} onOpenChange={setOpen} recovery={recovery} />
    </div>
  );
}
