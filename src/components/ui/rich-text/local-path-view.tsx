"use client";

import { useEffect } from "react";
import { useToast } from "@/components/ui/toast";
import {
  isAllowedLinkHref,
  isAllowedLocalPath,
  type LinkTarget,
  type OpenLocalPathResult,
} from "@/lib/rich-text/links";
import { richText as richTextMessages } from "@/lib/messages/notes";

type DesktopBridge = { openLocalPath?: (path: string) => Promise<OpenLocalPathResult> };

function desktopOpener() {
  return (window as Window & { desktop?: DesktopBridge }).desktop?.openLocalPath;
}

type RichTextLinkActions = {
  open: DesktopBridge["openLocalPath"];
  openUrl: (href: string) => void;
  openMail: (href: string) => void;
  fail: (title: string) => void;
};

const MAILTO = /^\s*mailto:/i;

/**
 * Opens what a rich-text link points at: the address in the browser, the e-mail
 * address in the mail app, the folder or document on this PC. The address and the
 * path are checked again here because the HTML they came from is document content,
 * and the desktop main process checks the path once more before it opens anything.
 */
function openRichTextLink(
  target: LinkTarget,
  { open, openUrl, openMail, fail }: RichTextLinkActions,
): void {
  const refused = () => fail(richTextMessages.localPathRefused);
  if (target.kind === "url") {
    if (!isAllowedLinkHref(target.href)) return refused();
    return MAILTO.test(target.href) ? openMail(target.href) : openUrl(target.href);
  }
  if (!isAllowedLocalPath(target.path)) return refused();
  // Only the desktop build can reach the disk: a web page is not allowed to.
  if (!open) return fail(richTextMessages.localPathWebOnly);
  open(target.path).then((result) => {
    if (result.ok) return;
    if (result.reason === "notFound") fail(richTextMessages.localPathNotFound);
    else refused();
  }, refused);
}

/** Folder links anywhere; an address only inside an editor, where the browser will not follow it. */
const LINK_SELECTOR = "a[data-local-path], [contenteditable='true'] a[href]";
const EDITOR_SELECTOR = "[contenteditable='true']";

/**
 * Which gesture follows a link: a left click, or Enter when the link has focus.
 * A left click works inside an editor too — a link that has to be Ctrl+clicked reads
 * as broken, which is what the client reported twice. The caret still lands where the
 * click did, because the browser places it on mousedown, so the text stays editable.
 * Enter is not a gesture inside an editor, where it starts a new line.
 */
function activates(event: Event, inEditor: boolean): boolean {
  const { button, key, repeat } = event as Partial<MouseEvent & KeyboardEvent>;
  if (event.type === "click") return button === 0;
  return !inEditor && event.type === "keydown" && key === "Enter" && repeat !== true;
}

/**
 * A click or Enter on a rich-text link opens it. It works inside an editor as well
 * as in a saved note, because a note is only ever read in its editor.
 */
export function activateRichTextLink(event: Event, actions: RichTextLinkActions): void {
  const target = event.target as Partial<Element> | null;
  const anchor = target?.closest?.(LINK_SELECTOR) ?? null;
  if (!anchor) return;
  if (!activates(event, anchor.closest(EDITOR_SELECTOR) !== null)) return;
  event.preventDefault();
  const path = anchor.getAttribute("data-local-path");
  const href = anchor.getAttribute("href");
  if (path === null) return openRichTextLink({ kind: "url", href: href ?? "" }, actions);
  // A folder link never carries an address as well: the sanitiser drops that shape.
  if (href !== null) return actions.fail(richTextMessages.localPathRefused);
  openRichTextLink({ kind: "localPath", path }, actions);
}

/**
 * Links in rich text (ADR-0075). One document listener, because the note view
 * renders sanitised HTML on the server. Nothing is drawn: following a link opens it,
 * and only a refusal is worth a word.
 */
export function RichTextLinkHandler() {
  const { toast } = useToast();

  useEffect(() => {
    const onActivate = (event: Event) =>
      activateRichTextLink(event, {
        open: desktopOpener(),
        openUrl: (href) => window.open(href, "_blank", "noopener,noreferrer"),
        // A detached anchor hands mailto: to the mail app without firing beforeunload on dirty forms.
        openMail: (href) => {
          const anchor = document.createElement("a");
          anchor.href = href;
          anchor.rel = "noopener noreferrer";
          anchor.click();
        },
        fail: (title) => toast({ variant: "error", title }),
      });
    document.addEventListener("click", onActivate);
    document.addEventListener("keydown", onActivate);
    return () => {
      document.removeEventListener("click", onActivate);
      document.removeEventListener("keydown", onActivate);
    };
  }, [toast]);

  return null;
}
