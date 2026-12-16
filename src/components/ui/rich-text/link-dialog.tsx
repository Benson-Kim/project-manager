"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { parseLinkInput } from "@/lib/rich-text/links";
import { richText as richTextMessages } from "@/lib/messages/notes";

/** What the desktop app lends this dialog: Windows' own folder and file picker. */
export type LocalTargetKind = "folder" | "file";
export type PickLocalPathResult =
  { ok: true; path: string } | { ok: false; reason: "cancelled" | "refused" };
type DesktopBridge = { pickLocalPath?: (kind: LocalTargetKind) => Promise<PickLocalPathResult> };

function desktopPicker() {
  return (window as Window & { desktop?: DesktopBridge }).desktop?.pickLocalPath;
}

/** The bridge is there or it is not, for as long as the page lives: nothing to subscribe to. */
const noChange = () => () => {};

/** Only the desktop build can show a Windows picker, and only it can open what is picked. */
function useDesktopPicker(): boolean {
  return useSyncExternalStore(
    noChange,
    () => desktopPicker() !== undefined,
    () => false,
  );
}

/**
 * Link address dialog (Ctrl+K or the toolbar's Link button). No <form>: the
 * dialog renders in a portal but React events still bubble to the editor's
 * form, and a nested submit would reach the form's onSubmit. Enter applies.
 */
export function LinkDialog({
  open,
  initialHref,
  onApply,
  onApplyLocalPath,
  onRemove,
  onOpenChange,
}: {
  open: boolean;
  initialHref: string;
  onApply: (href: string) => void;
  /** Without it, a folder path is refused like any other invalid address. */
  onApplyLocalPath?: (path: string) => void;
  onRemove: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={richTextMessages.link}>
      {/* Remounted per opening, so the address starts from the current link. */}
      {open ? (
        <LinkFields
          initialHref={initialHref}
          onApply={onApply}
          onApplyLocalPath={onApplyLocalPath}
          onRemove={onRemove}
          onCancel={() => onOpenChange(false)}
        />
      ) : null}
    </Dialog>
  );
}

function LinkFields({
  initialHref,
  onApply,
  onApplyLocalPath,
  onRemove,
  onCancel,
}: {
  initialHref: string;
  onApply: (href: string) => void;
  onApplyLocalPath?: (path: string) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const [address, setAddress] = useState(initialHref);
  const [error, setError] = useState<string | null>(null);
  const canPick = useDesktopPicker() && onApplyLocalPath !== undefined;

  const apply = () => {
    const target = parseLinkInput(address);
    if (target.kind === "url") onApply(target.href);
    else if (target.kind === "localPath" && onApplyLocalPath) onApplyLocalPath(target.path);
    else if (target.kind === "refused" && target.reason === "executable")
      setError(richTextMessages.localPathBlocked);
    else setError(richTextMessages.linkInvalid);
  };

  /** The picked path lands in the box rather than applying itself, so it can still be read or changed. */
  const choose = (kind: LocalTargetKind) => {
    const pick = desktopPicker();
    if (!pick) return;
    pick(kind).then((result) => {
      if (result.ok) {
        setAddress(result.path);
        setError(null);
      } else if (result.reason === "refused") {
        setError(richTextMessages.localPathBlocked);
      }
    }, undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      <Field
        label={richTextMessages.linkAddress}
        name="rich-text-link"
        errors={error ? [error] : undefined}
      >
        {/* type="text": a url input refuses a folder path such as C:\Projects. */}
        <Input
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
            }
          }}
        />
      </Field>
      {canPick ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="compact" onClick={() => choose("folder")}>
            {richTextMessages.chooseFolder}
          </Button>
          <Button variant="secondary" size="compact" onClick={() => choose("file")}>
            {richTextMessages.chooseFile}
          </Button>
        </div>
      ) : null}
      <DialogActions onCancel={onCancel} size="compact">
        {initialHref ? (
          <Button variant="secondary" size="compact" onClick={onRemove}>
            {richTextMessages.removeLink}
          </Button>
        ) : null}
        <Button size="compact" onClick={apply}>
          {richTextMessages.applyLink}
        </Button>
      </DialogActions>
    </div>
  );
}
