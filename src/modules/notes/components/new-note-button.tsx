"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";
import { notifySaved } from "@/lib/cross-window";
import { notes as notesMessages } from "@/lib/messages/notes";
import { createNoteAction } from "../actions";
import { noteHref } from "../note-links";

/**
 * "New notebook": creates an untitled notebook with one empty page and opens its
 * workspace. A null project puts it in the project-less shared space.
 */
export function NewNoteButton({ projectId }: { projectId: number | null }) {
  const router = useAskingRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();

  const create = () =>
    startTransition(async () => {
      const result = await createNoteAction({ projectId, title: notesMessages.untitled });
      if (result.ok) {
        notifySaved({ projectId, moduleKey: "notes" });
        router.push(noteHref(result.data));
      } else if (result.error.code === "UNAUTHENTICATED") {
        router.push("/login?reason=expired");
      } else {
        toast({ variant: "error", title: result.error.message });
      }
    });

  return (
    <Button variant="secondary" pending={pending} onClick={create} data-testid="new-note">
      {projectId === null ? notesMessages.newSharedNote : notesMessages.newNote}
    </Button>
  );
}
