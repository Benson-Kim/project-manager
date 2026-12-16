"use client";

import { useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import {
  conflictRecovery as conflictRecoveryMessages,
  errors as errorsMessages,
} from "@/lib/messages/common";
import {
  copyFileName,
  formValues,
  unsavedText,
  withoutIdentity,
  type ConflictRecovery,
} from "../conflict-recovery";

const M = conflictRecoveryMessages;

export interface FormRecoveryOptions {
  /** The record's name, for the downloaded file. */
  name: string;
  /** The fields that make the form this record (its id, its version): left out of a new copy. */
  identity: readonly string[];
  /** The record's create action; without it there is no "Save as new copy". */
  create?: (data: FormData) => Promise<ActionResult<unknown>>;
  /** After a new copy is saved, e.g. close the sheet. */
  onCreated?: () => void;
}

/**
 * A form's way out of a conflict: what is in the form now, as a text file, or as a new record
 * through the record's own create action. `track` takes the form, as a ref or at submit.
 */
export function useFormRecovery({ name, identity, create, onCreated }: FormRecoveryOptions) {
  const router = useRouter();
  const form = useRef<HTMLFormElement | null>(null);
  const track = useCallback((element: HTMLFormElement | null) => {
    if (element) form.current = element;
  }, []);

  const recovery: ConflictRecovery = {
    unsavedCopy: () => ({
      fileName: copyFileName(M.fileName(name), "txt"),
      type: "text/plain;charset=utf-8",
      content: unsavedText(form.current ? formValues(form.current) : []),
    }),
    saveAsNew: create
      ? async () => {
          if (!form.current) return { ok: false, message: errorsMessages.INTERNAL };
          const result = await create(withoutIdentity(new FormData(form.current), identity));
          if (!result.ok) return { ok: false, message: result.error.message };
          onCreated?.();
          router.refresh();
          notifySaved();
          return { ok: true };
        }
      : undefined,
  };

  return { track, recovery };
}
