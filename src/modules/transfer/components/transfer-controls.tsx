"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages } from "@/lib/messages/common";
import { transfer as transferMessages } from "@/lib/messages/governance";
import { transferDownloadHref, type TransferModuleKey } from "../module-keys";
import type { TransferReport } from "../report";
import { TransferReportSummary } from "./transfer-report-summary";

const T = transferMessages;

export type TransferAction = (input: {
  projectId: number;
  contents: string;
}) => Promise<ActionResult<TransferReport>>;

interface TransferControlsProps {
  projectId: number;
  module: TransferModuleKey;
  /** Whether this person may write the module's rows; without it only saving a copy is offered. */
  canImport: boolean;
  preview: TransferAction;
  apply: TransferAction;
}

/**
 * Saving a copy of one module's records, and bringing one back in. The same control serves every
 * module that travels: what changes between them is the file the link points at and the two
 * actions the page hands in.
 *
 * Saving is an ordinary link to the file route, the way the other downloads work. Bringing one in
 * reads the chosen file, asks the server what it would do, and shows that before anything is
 * written; only the button in the dialog writes.
 */
export function TransferControls({
  projectId,
  module,
  canImport,
  preview,
  apply,
}: TransferControlsProps) {
  const input = useRef<HTMLInputElement>(null);
  const fileSeq = useRef(0);
  const [contents, setContents] = useState<string | null>(null);
  const [report, setReport] = useState<TransferReport | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const close = () => {
    fileSeq.current += 1;
    setContents(null);
    setReport(null);
  };

  const fail = (title: string) => {
    close();
    toast({ variant: "error", title });
  };

  const onFile = async (file: File | undefined) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    const seq = ++fileSeq.current;
    let text: string;
    try {
      text = await file.text();
    } catch {
      if (seq === fileSeq.current) fail(T.unreadableFile);
      return;
    }
    if (seq !== fileSeq.current) return;
    setContents(text);
    setReport(null);
    try {
      const result = await preview({ projectId, contents: text });
      if (seq !== fileSeq.current) return;
      if (!result.ok) {
        fail(result.error.message);
        return;
      }
      setReport(result.data);
    } catch {
      if (seq === fileSeq.current) fail(errorsMessages.INTERNAL);
    }
  };

  const confirm = () => {
    if (contents === null) return;
    startTransition(async () => {
      try {
        const result = await apply({ projectId, contents });
        if (!result.ok) {
          fail(result.error.message);
          return;
        }
        close();
        toast({ variant: "success", title: T.imported });
        router.refresh();
        notifySaved();
      } catch {
        fail(errorsMessages.INTERNAL);
      }
    });
  };

  return (
    <>
      <a
        className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-raised"
        href={transferDownloadHref(projectId, module)}
        data-testid="transfer-save-copy"
      >
        {T.saveCopy}
      </a>
      {canImport ? (
        <>
          <Button
            variant="secondary"
            onClick={() => input.current?.click()}
            data-testid="transfer-bring-in"
          >
            {T.bringIn}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".modulus,application/json"
            className="hidden"
            aria-label={T.chooseFile}
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
        </>
      ) : null}
      <Dialog
        open={contents !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={T.importTitle}
        description={T.importIntro}
      >
        {report === null ? (
          <p className="text-sm text-ink-muted">{T.checking}</p>
        ) : (
          <TransferReportSummary report={report} />
        )}
        <DialogActions onCancel={close}>
          <Button onClick={confirm} pending={pending} disabled={report === null}>
            {T.confirmImport}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
