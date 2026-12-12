"use client";

import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { SharedEditorToolbar, useSharedToolbar } from "@/components/ui/rich-text/shared-toolbar";
import { useToast } from "@/components/ui/toast";
import { messages } from "@/lib/messages";
import { NOTE_PAGES_MAX, type NoteSectionRow, type NoteTabRow } from "../../schemas/note";
import {
  PAGE_FONT_FAMILIES,
  PAGE_FONT_SIZE_CHOICES,
  PAGE_NUMBER_STYLES,
  type PageFontFamily,
  type PageFontSize,
  type PageImage,
  type PageLayout,
  type PageNumberStyle,
} from "../../schemas/page-layout";

import { newImage } from "../../notebook/page-model";
import { PAGE_TEMPLATES, type PageTemplate } from "../../notebook/templates";
import { uploadNoteImage } from "../../notebook/upload-image";
import { InlineRename } from "./inline-rename";
import { useDismiss } from "./use-dismiss";

const M = messages.notes;

const FAMILY_LABELS: Record<PageFontFamily, string> = {
  "font-sans": M.fontSans,
  "font-serif": M.fontSerif,
  "font-mono": M.fontMono,
  "font-display": M.fontDisplay,
};

const NUMBER_STYLE_LABELS: Record<PageNumberStyle, string> = {
  "page-x-of-y": M.pageOf(1, 2),
  "x-slash-y": "1 / 2",
  roman: "I / II",
  hidden: M.pageNumberHidden,
};

/**
 * The block styles the page offers beside the editor's own toolbar: the paragraph it starts in,
 * a pulled quote, and inline code. Each acts on whichever box was last worked in.
 */
const BLOCK_STYLES = [
  {
    key: "body",
    label: M.styleBody,
    apply: (editor: Editor) => editor.chain().focus().setParagraph().unsetCode().run(),
    active: (editor: Editor) =>
      editor.isActive("paragraph") && !editor.isActive("blockquote") && !editor.isActive("code"),
  },
  {
    key: "quote",
    label: M.styleQuote,
    apply: (editor: Editor) => editor.chain().focus().toggleBlockquote().run(),
    active: (editor: Editor) => editor.isActive("blockquote"),
  },
  {
    key: "code",
    label: M.styleCode,
    apply: (editor: Editor) => editor.chain().focus().toggleCode().run(),
    active: (editor: Editor) => editor.isActive("code"),
  },
] as const;

export interface FormatBarProps {
  sections: NoteSectionRow[];
  activeSectionId: number | null;
  onSelectSection: (id: number) => void;
  onAddTab: () => void;
  onRenameTab: (sectionId: number, title: string) => void;
  onDeleteTab: (sectionId: number) => void;
  onMoveTab: (offset: -1 | 1) => void;
  onRemoveTabs: () => void;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  layout: PageLayout;
  onFontFamily: (family: PageFontFamily) => void;
  onFontSize: (size: PageFontSize) => void;
  pages: NoteTabRow[];
  pageIndex: number;
  pageLabel: string;
  pageNumberStyle: PageNumberStyle;
  onStepPage: (delta: number) => void;
  onSelectPage: (id: number) => void;
  onAddPage: () => void;
  onMovePage: (offset: -1 | 1) => void;
  onMovePageToTab: (sectionId: number) => void;
  onDeletePage: (id: number) => void;
  pagesFull: boolean;
  onPageNumberStyle: (style: PageNumberStyle) => void;
  onAddSticky: () => void;
  onInsertImage: (image: PageImage) => void;
  onApplyTemplate: (template: PageTemplate, mode: "replace" | "new-page") => void;
  onComment: (quote: string) => void;
  noteId: number;
}

/**
 * The strip under the header (ADR-0084): the note's tabs on the left, the formatting controls in
 * the middle — the page's typography beside the editor's own toolbar, which keeps every control
 * it has — and the page switcher on the right.
 */
export function FormatBar(props: FormatBarProps) {
  const [popover, setPopover] = useState<"font" | "insert" | "pages" | null>(null);

  const close = useCallback(() => setPopover(null), []);
  useDismiss(popover !== null, close);

  const open = (which: "font" | "insert" | "pages") =>
    setPopover((current) => (current === which ? null : which));

  return (
    <div
      data-testid="note-format-bar"
      onClick={(e) => e.stopPropagation()}
      className="nb-no-print z-20 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200/60 bg-[#FAFAFB]/95 px-4 py-1.5 text-xs backdrop-blur-sm sm:px-6 dark:border-slate-800/60 dark:bg-[#0B0F19]/95"
    >
      <Tabs {...props} />
      <Controls {...props} popover={popover} onOpen={open} />
      <Pages {...props} popover={popover} onOpen={open} onClose={close} />
    </div>
  );
}

/**
 * A popover under the control that opened it. The strip wraps on a narrow window, so a panel
 * anchored to one side can end up off the edge of the column; this measures itself once and
 * swings to the other side when it has to, which keeps every control in it reachable.
 */
function Popover({
  side,
  className,
  children,
}: {
  side: "left" | "right";
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [swung, setSwung] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // After paint, so the measurement is of the panel as it really sits.
    const frame = requestAnimationFrame(() => {
      const box = el.getBoundingClientRect();
      const room = el.offsetParent?.getBoundingClientRect();
      const leftEdge = room ? Math.max(room.left, 0) : 0;
      setSwung(box.left < leftEdge + 8 || box.right > window.innerWidth - 8);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const anchored = (side === "right") !== swung ? "right-0" : "left-0";
  return (
    <div ref={ref} className={`${className} ${anchored}`}>
      {children}
    </div>
  );
}

const TAB_ACTION =
  "rounded-md px-1.5 py-1 text-slate-500 transition-colors hover:bg-slate-200/60 hover:text-slate-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100";

/** What a focused tab answers to, said out loud for anyone who cannot reach the × with a mouse. */
function tabShortcuts(canRename: boolean, canRemove: boolean): string | undefined {
  const keys = [canRename ? "F2" : null, canRemove ? "Delete" : null].filter(Boolean);
  return keys.length > 0 ? keys.join(" ") : undefined;
}

function Tabs({
  sections,
  activeSectionId,
  onSelectSection,
  onAddTab,
  onRenameTab,
  onDeleteTab,
  onMoveTab,
  onRemoveTabs,
  canCreate,
  canUpdate,
  canDelete,
}: FormatBarProps) {
  const index = sections.findIndex((s) => s.NoteSectionId === activeSectionId);
  const [renamingId, setRenamingId] = useState<number | null>(null);

  return (
    <div className="flex min-w-0 items-center gap-1">
      {sections.length > 0 ? (
        <div
          // While a tab is being renamed its place holds a text box, not a tab, so the strip sets
          // the tablist role aside for that moment rather than claim a row it has not got.
          role={renamingId === null ? "tablist" : undefined}
          aria-label={M.tabs}
          className="flex items-center gap-1"
        >
          {sections.map((tab) => {
            const active = tab.NoteSectionId === activeSectionId;

            if (renamingId === tab.NoteSectionId) {
              return (
                <InlineRename
                  key={tab.NoteSectionId}
                  value={tab.Title}
                  label={M.tabTitle}
                  testId="note-tab-title"
                  className="w-32"
                  onDone={(title) => {
                    setRenamingId(null);
                    if (title && title !== tab.Title) onRenameTab(tab.NoteSectionId, title);
                  }}
                />
              );
            }

            return (
              <div
                key={tab.NoteSectionId}
                role="tab"
                tabIndex={0}
                aria-selected={active}
                aria-keyshortcuts={tabShortcuts(canUpdate, canDelete && sections.length > 1)}
                data-testid="note-section"
                title={canUpdate ? M.tabHint : undefined}
                onClick={() => onSelectSection(tab.NoteSectionId)}
                onDoubleClick={() => {
                  if (canUpdate) setRenamingId(tab.NoteSectionId);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectSection(tab.NoteSectionId);
                  } else if (event.key === "F2" && canUpdate) {
                    event.preventDefault();
                    setRenamingId(tab.NoteSectionId);
                  } else if (event.key === "Delete" && canDelete && sections.length > 1) {
                    event.preventDefault();
                    onDeleteTab(tab.NoteSectionId);
                  }
                }}
                className={`group flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition-colors ${
                  active
                    ? "bg-slate-200/75 font-medium text-slate-900 dark:bg-slate-800 dark:text-white"
                    : "text-slate-500 hover:bg-slate-200/50 dark:text-slate-400 dark:hover:bg-slate-800/60"
                }`}
              >
                <span className="max-w-[130px] truncate">{tab.Title}</span>
                {canDelete && sections.length > 1 ? (
                  // Not a button: a control inside a tab is a control a screen reader can land on
                  // with nowhere to go, and a negative tabindex does not change that. It is a mark
                  // the mouse can hit, and the keyboard removes the tab with Delete instead.
                  <span
                    role="presentation"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDeleteTab(tab.NoteSectionId);
                    }}
                    title={M.deleteTab}
                    data-testid="note-tab-delete"
                    className="shrink-0 cursor-pointer text-slate-400 opacity-0 transition-opacity group-hover:opacity-100 hover:text-rose-500"
                  >
                    <svg
                      className="h-3 w-3"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      aria-hidden="true"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {canCreate ? (
        <button
          type="button"
          onClick={onAddTab}
          title={M.addTab}
          aria-label={M.addTab}
          data-testid="note-add-tab"
          className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:bg-slate-200/50 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          +
        </button>
      ) : null}

      {sections.length > 0 ? (
        <div className="flex items-center gap-0.5 border-l border-slate-200 pl-1 dark:border-slate-800">
          {canUpdate ? (
            <>
              <button
                type="button"
                onClick={() => onMoveTab(-1)}
                disabled={index <= 0}
                title={M.moveTabLeft}
                aria-label={M.moveTabLeft}
                data-testid="note-section-move-left"
                className={TAB_ACTION}
              >
                ‹
              </button>
              <button
                type="button"
                onClick={() => onMoveTab(1)}
                disabled={index < 0 || index >= sections.length - 1}
                title={M.moveTabRight}
                aria-label={M.moveTabRight}
                data-testid="note-section-move-right"
                className={TAB_ACTION}
              >
                ›
              </button>
            </>
          ) : null}
          {canDelete ? (
            <button
              type="button"
              onClick={onRemoveTabs}
              title={M.removeTabs}
              aria-label={M.removeTabs}
              data-testid="note-tabs-remove"
              className={`${TAB_ACTION} text-[11px]`}
            >
              {M.removeTabs}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Controls({
  layout,
  onFontFamily,
  onFontSize,
  canUpdate,
  popover,
  onOpen,
  onAddSticky,
  onInsertImage,
  onApplyTemplate,
  onComment,
  noteId,
}: FormatBarProps & { popover: string | null; onOpen: (which: "font" | "insert") => void }) {
  const { toast } = useToast();
  const shared = useSharedToolbar();
  const [busy, setBusy] = useState(false);

  if (!canUpdate) return <div />;

  const uploadOwn = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    const result = await uploadNoteImage(noteId, file.name, file);
    setBusy(false);
    if (!result.ok) {
      toast({ variant: "error", title: result.message });
      return;
    }
    onInsertImage(newImage({ title: file.name, src: result.src, caption: file.name }));
  };

  return (
    <div className="flex flex-wrap items-center gap-0.5">
      <div className="relative">
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            onOpen("font");
          }}
          title={M.typography}
          className="flex h-7 items-center gap-1 rounded-lg px-2 font-medium text-slate-700 transition-colors hover:bg-slate-200/60 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <span>Aa</span>
          <svg
            className="h-3 w-3 text-slate-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
        {popover === "font" ? (
          <Popover
            side="left"
            className="nb-glass nb-pop absolute top-9 z-50 w-60 space-y-3 rounded-2xl p-3"
          >
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {M.fontFamily}
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {PAGE_FONT_FAMILIES.map((family) => (
                  <button
                    key={family}
                    type="button"
                    onClick={() => onFontFamily(family)}
                    className={`${family} rounded-lg border py-1.5 transition-colors ${
                      layout.fontFamily === family
                        ? "border-transparent bg-slate-900 text-white dark:bg-brand-600"
                        : "border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    {FAMILY_LABELS[family]}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {M.blockStyle}
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                {BLOCK_STYLES.map(({ key, label, apply, active }) => {
                  const editor = shared?.active?.editor;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={!editor}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor && apply(editor)}
                      className={`rounded-lg border py-1.5 transition-colors disabled:opacity-40 ${
                        editor && active(editor)
                          ? "border-transparent bg-slate-900 text-white dark:bg-brand-600"
                          : "border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {M.textSize}
              </div>
              <div className="grid grid-cols-4 gap-1 text-[11px]">
                {PAGE_FONT_SIZE_CHOICES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => onFontSize(size)}
                    className={`rounded-lg border py-1 tabular-nums transition-colors ${
                      layout.fontSize === size
                        ? "border-transparent bg-slate-900 text-white dark:bg-brand-600"
                        : "border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    {size.replace("px", "")}
                  </button>
                ))}
              </div>
            </div>
          </Popover>
        ) : null}
      </div>

      <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-800" />

      {/* Every control the editor already had stays here, in this one strip. */}
      <SharedEditorToolbar inline />

      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          onComment(window.getSelection()?.toString().trim().slice(0, 400) ?? "");
        }}
        title={M.commentOnSelection}
        className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <svg
          className="h-3.5 w-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </button>

      <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-800" />

      <div className="relative">
        <button
          type="button"
          onClick={() => onOpen("insert")}
          title={M.insertHint}
          data-testid="note-insert"
          className="flex h-7 items-center gap-1 rounded-lg px-2.5 font-medium text-slate-800 transition-colors hover:bg-slate-200/60 dark:text-slate-100 dark:hover:bg-slate-800"
        >
          <svg
            className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            aria-hidden="true"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>{M.insert}</span>
        </button>
        {popover === "insert" ? (
          <Popover
            side="right"
            className="nb-glass nb-pop absolute top-9 z-50 w-72 space-y-3 rounded-2xl p-3.5"
          >
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onAddSticky();
                  onOpen("insert");
                }}
                className="rounded-xl bg-slate-100/80 px-2.5 py-2 text-left font-medium text-slate-700 transition-colors hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {M.stickyNote}
              </button>
              <TemplatesButton onApplyTemplate={onApplyTemplate} />
            </div>
            <div className="border-t border-slate-200/70 pt-2 dark:border-slate-700/70">
              <label className="block cursor-pointer rounded-xl bg-slate-100/80 px-2.5 py-2 text-center font-medium text-slate-700 transition-colors hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700">
                {M.upload}
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.gif,.webp"
                  className="hidden"
                  onChange={(e) => void uploadOwn(e.target.files?.[0])}
                />
              </label>
            </div>
          </Popover>
        ) : null}
      </div>
    </div>
  );
}

function TemplatesButton({
  onApplyTemplate,
}: {
  onApplyTemplate: (template: PageTemplate, mode: "replace" | "new-page") => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl bg-slate-100/80 px-2.5 py-2 text-left font-medium text-slate-700 transition-colors hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700"
      >
        {M.template}
      </button>
      {open
        ? // The Insert popover is frosted, and a frosted ancestor becomes the frame
          // a fixed overlay is measured against, which would pin this dialog inside
          // that small panel. It belongs to the page, so it is rendered there.
          createPortal(
            <div
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="nb-pop w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
                  <h3 className="text-sm font-semibold">{M.templates}</h3>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="text-slate-400 hover:text-slate-700"
                    aria-label={messages.actions.close}
                  >
                    ×
                  </button>
                </div>
                <div className="grid max-h-[70vh] grid-cols-1 gap-3 overflow-y-auto p-5 sm:grid-cols-2">
                  {PAGE_TEMPLATES.map((template) => (
                    <div
                      key={template.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 p-4 dark:border-slate-800"
                    >
                      <div>
                        <h4 className="text-sm font-semibold">{template.name}</h4>
                        <p className="mt-1 text-xs text-slate-500">{template.description}</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onApplyTemplate(template, "replace");
                            setOpen(false);
                          }}
                          className="flex-1 rounded-lg bg-slate-900 py-1.5 text-xs font-medium text-white dark:bg-brand-600"
                        >
                          {messages.actions.confirm}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onApplyTemplate(template, "new-page");
                            setOpen(false);
                          }}
                          className="flex-1 rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          {M.addPage}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function Pages({
  sections,
  activeSectionId,
  pages,
  pageIndex,
  pageLabel,
  pageNumberStyle,
  pagesFull,
  onStepPage,
  onSelectPage,
  onAddPage,
  onMovePage,
  onMovePageToTab,
  onDeletePage,
  onPageNumberStyle,
  canCreate,
  canDelete,
  canUpdate,
  popover,
  onOpen,
  onClose,
}: FormatBarProps & {
  popover: string | null;
  onOpen: (which: "pages") => void;
  onClose: () => void;
}) {
  const activePage = pages[pageIndex];
  const lastOfTab = activeSectionId !== null && pages.length <= 1;
  return (
    // ml-auto keeps the page switcher at the right even when the strip wraps onto another row,
    // so its popover opens over the sheet and never off the edge of the column.
    <div className="relative ml-auto flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => onStepPage(-1)}
        disabled={pageIndex <= 0}
        title={M.previousPage}
        className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-200/50 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        <svg
          className="h-3.5 w-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
      <button
        type="button"
        onClick={() => onOpen("pages")}
        data-testid="note-pages"
        aria-label={M.pagesInTab}
        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium tabular-nums text-slate-600 transition-colors hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <span>{pageLabel}</span>
        <svg
          className="h-3 w-3 text-slate-400"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      <button
        type="button"
        onClick={() => onStepPage(1)}
        disabled={pageIndex >= pages.length - 1}
        title={M.nextPage}
        className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-200/50 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        <svg
          className="h-3.5 w-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>

      {popover === "pages" ? (
        <Popover
          side="right"
          className="nb-glass nb-pop absolute top-9 z-50 w-64 space-y-3 rounded-2xl p-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.pagesInTab}
            </span>
            {canCreate ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAddPage();
                }}
                disabled={pagesFull}
                title={pagesFull ? M.pageLimit(NOTE_PAGES_MAX) : M.addPage}
                data-testid="note-add-page"
                className="text-[11px] font-semibold text-brand-600 hover:underline disabled:opacity-40 dark:text-brand-400"
              >
                {M.addPageShort}
              </button>
            ) : null}
          </div>
          <div role="tablist" aria-label={M.pages} className="max-h-48 space-y-1 overflow-y-auto">
            {pages.map((page, index) => (
              <div
                key={page.NoteTabId}
                role="tab"
                tabIndex={0}
                aria-selected={index === pageIndex}
                data-testid="note-tab"
                onClick={() => {
                  onClose();
                  onSelectPage(page.NoteTabId);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onClose();
                    onSelectPage(page.NoteTabId);
                  }
                }}
                className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 ${
                  index === pageIndex
                    ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-600/20 dark:text-brand-400"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <span className="truncate">
                  <span className="mr-1.5 font-mono text-[10px] opacity-60">{index + 1}.</span>
                  {page.Title ?? M.untitledPage}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1 border-t border-slate-200/70 pt-2.5 dark:border-slate-700/70">
            {canUpdate ? (
              <>
                <button
                  type="button"
                  onClick={() => onMovePage(-1)}
                  disabled={pageIndex <= 0}
                  title={M.moveLeft}
                  aria-label={M.moveLeft}
                  data-testid="note-page-move-left"
                  className={TAB_ACTION}
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => onMovePage(1)}
                  disabled={pageIndex >= pages.length - 1}
                  title={M.moveRight}
                  aria-label={M.moveRight}
                  data-testid="note-page-move-right"
                  className={TAB_ACTION}
                >
                  ›
                </button>
              </>
            ) : null}
            {canDelete ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  if (activePage) onDeletePage(activePage.NoteTabId);
                }}
                disabled={!activePage || lastOfTab || pages.length <= 1}
                title={lastOfTab ? M.lastPageOfTab : M.deletePage}
                aria-label={M.deletePage}
                data-testid="note-page-delete"
                className={`${TAB_ACTION} hover:text-rose-500`}
              >
                {M.deletePage}
              </button>
            ) : null}
          </div>

          {canUpdate && sections.length > 0 ? (
            <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-700/70">
              <span className="text-[11px] text-slate-500">{M.moveToTab}</span>
              <select
                value=""
                disabled={lastOfTab}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  onClose();
                  if (id) onMovePageToTab(id);
                }}
                data-testid="note-page-move-to-tab"
                aria-label={M.moveToTab}
                className="cursor-pointer rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 focus:outline-none disabled:opacity-40 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="">{M.moveToTab}</option>
                {sections
                  .filter((s) => s.NoteSectionId !== activeSectionId)
                  .map((s) => (
                    <option key={s.NoteSectionId} value={s.NoteSectionId}>
                      {s.Title}
                    </option>
                  ))}
              </select>
            </div>
          ) : null}
          {canUpdate ? (
            <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-700/70">
              <span className="text-[11px] text-slate-500">{M.pageNumbers}</span>
              <select
                value={pageNumberStyle}
                onChange={(e) => onPageNumberStyle(e.target.value as PageNumberStyle)}
                className="cursor-pointer rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 focus:outline-none dark:bg-slate-800 dark:text-slate-200"
                aria-label={M.pageNumbers}
              >
                {PAGE_NUMBER_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {NUMBER_STYLE_LABELS[style]}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </Popover>
      ) : null}
    </div>
  );
}
