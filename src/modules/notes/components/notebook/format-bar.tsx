"use client";

import type { Editor } from "@tiptap/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ContextMenu } from "@/components/ui/context-menu";
import { MenuButton } from "@/components/ui/menu";
import { usePopoverPlacement } from "@/components/ui/popover-placement";
import { SharedEditorToolbar, useSharedToolbar } from "@/components/ui/rich-text/shared-toolbar";
import { useToast } from "@/components/ui/toast";
import {
  notes as notesMessages,
  pageTemplates as pageTemplatesMessages,
} from "@/lib/messages/notes";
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
import { uploadNoteImage } from "../../notebook/upload-image";
import type { Followed } from "@/lib/edit-row-version";
import { InlineRename } from "./inline-rename";
import { useDismiss } from "./use-dismiss";

const M = notesMessages;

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
  onRenameTab: (sectionId: number, title: string, opened: Followed<number, string>) => void;
  onDeleteTab: (sectionId: number) => void;
  /** Moves a tab one place; the open tab unless another is named. */
  onMoveTab: (offset: -1 | 1, sectionId?: number) => void;
  onRemoveTabs: () => void;
  canCreate: boolean;
  canUpdate: boolean;
  /** There is a page open to write on; an empty tab or note has none. */
  canWrite: boolean;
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
  /** Opens Insert > Templates. */
  onOpenTemplates: () => void;
  /** Opens a new template made from this page. */
  onSaveAsTemplate: () => void;
  onComment: (quote: string) => void;
  noteId: number;
}

/**
 * The strip under the header (ADR-0084): the note's tabs on the left, the formatting controls in
 * the middle — the page's typography beside the editor's own toolbar, which keeps every control
 * it has — and the page switcher on the right.
 *
 * It takes no backdrop blur and no z-index. Its menus are fixed to the window, and a blur would hold
 * them inside the strip, where the workspace cuts them off; a z-index would keep them under the
 * header above and the sticky notes below.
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
      className="nb-no-print flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200/60 bg-[#FAFAFB] px-pad py-1 text-xs dark:border-slate-800/60 dark:bg-[#0B0F19]"
    >
      <Tabs {...props} />
      <Controls {...props} popover={popover} onOpen={open} />
      <Pages {...props} popover={popover} onOpen={open} onClose={close} />
    </div>
  );
}

/**
 * A popover under the control that opened it, fixed to the window (usePopoverPlacement) so the
 * notebook's scrolling panes never cut it off: lined up with the control's left edge ("left") or
 * right edge ("right"), moved back inside the window when it would run off, and opened upward when
 * there is no room below.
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
  const anchorRef = useRef<HTMLElement | null>(null);
  // The control's wrapper is the anchor; set before the placement below measures it.
  useLayoutEffect(() => {
    anchorRef.current = ref.current?.parentElement ?? null;
  }, []);
  usePopoverPlacement(anchorRef, ref, true, { align: side === "left" ? "start" : "end" });
  // The wrapper is placed; the panel inside animates in, so the measuring never sees it moving.
  return (
    <div ref={ref} className="fixed z-(--z-dropdown)">
      <div className={className}>{children}</div>
    </div>
  );
}

const TAB_ACTION =
  "inline-flex min-h-6 min-w-6 items-center justify-center rounded-md px-1.5 py-1 text-slate-500 transition-colors hover:bg-slate-200/60 hover:text-slate-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100";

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
  const [menu, setMenu] = useState<{ sectionId: number; at: { x: number; y: number } } | null>(
    null,
  );
  const canRemoveOne = canDelete;
  const menuAt = menu ? sections.findIndex((s) => s.NoteSectionId === menu.sectionId) : -1;
  const menuTab = menuAt >= 0 ? sections[menuAt] : undefined;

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
                  rowVer={tab.RowVer}
                  label={M.tabTitle}
                  testId="note-tab-title"
                  className="w-32"
                  onDone={(title, opened) => {
                    setRenamingId(null);
                    if (title && title !== tab.Title) {
                      onRenameTab(tab.NoteSectionId, title, opened);
                    }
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
                aria-keyshortcuts={tabShortcuts(canUpdate, canRemoveOne)}
                data-testid="note-section"
                title={canUpdate ? M.tabHint : undefined}
                onClick={() => onSelectSection(tab.NoteSectionId)}
                onDoubleClick={() => {
                  if (canUpdate) setRenamingId(tab.NoteSectionId);
                }}
                onContextMenu={(event) => {
                  if (!canUpdate && !canRemoveOne) return;
                  event.preventDefault();
                  setMenu({
                    sectionId: tab.NoteSectionId,
                    at: { x: event.clientX, y: event.clientY },
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectSection(tab.NoteSectionId);
                  } else if (event.key === "F2" && canUpdate) {
                    event.preventDefault();
                    setRenamingId(tab.NoteSectionId);
                  } else if (event.key === "Delete" && canRemoveOne) {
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
                {canRemoveOne ? (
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
                    className={`relative shrink-0 cursor-pointer text-slate-400 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:text-rose-500 after:content-[''] after:absolute after:-inset-1.5 ${
                      active ? "opacity-100" : "opacity-0"
                    }`}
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

      {menu && menuTab ? (
        <ContextMenu at={menu.at} label={M.tabMenu(menuTab.Title)} onClose={() => setMenu(null)}>
          {canUpdate ? (
            <>
              <MenuButton
                testId="note-tab-menu-rename"
                shortcut={{ label: "F2", keys: "F2" }}
                onClick={() => setRenamingId(menuTab.NoteSectionId)}
              >
                {M.renameTab}
              </MenuButton>
              {menuAt > 0 ? (
                <MenuButton
                  testId="note-tab-menu-left"
                  onClick={() => onMoveTab(-1, menuTab.NoteSectionId)}
                >
                  {M.moveTabLeft}
                </MenuButton>
              ) : null}
              {menuAt < sections.length - 1 ? (
                <MenuButton
                  testId="note-tab-menu-right"
                  onClick={() => onMoveTab(1, menuTab.NoteSectionId)}
                >
                  {M.moveTabRight}
                </MenuButton>
              ) : null}
            </>
          ) : null}
          {canRemoveOne ? (
            <MenuButton
              testId="note-tab-menu-delete"
              tone="danger"
              shortcut={{ label: "Del", keys: "Delete" }}
              onClick={() => onDeleteTab(menuTab.NoteSectionId)}
            >
              {M.deleteTab}
            </MenuButton>
          ) : null}
        </ContextMenu>
      ) : null}

      {canCreate ? (
        <button
          type="button"
          onClick={onAddTab}
          title={M.addTab}
          aria-label={M.addTab}
          data-testid="note-add-tab"
          className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md px-2 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:bg-slate-200/50 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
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
                onClick={() => activeSectionId !== null && setRenamingId(activeSectionId)}
                disabled={activeSectionId === null}
                aria-label={M.renameLabel}
                data-testid="note-section-rename"
                className={TAB_ACTION}
              >
                <svg
                  className="h-3 w-3"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  aria-hidden="true"
                >
                  <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L5.5 12.7l-3 .8.8-3 8.2-8z" />
                </svg>
              </button>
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
              title={M.removeTabsHint}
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
  canWrite,
  popover,
  onOpen,
  onAddSticky,
  onInsertImage,
  onOpenTemplates,
  onSaveAsTemplate,
  onComment,
  noteId,
}: FormatBarProps & { popover: string | null; onOpen: (which: "font" | "insert") => void }) {
  const { toast } = useToast();
  const shared = useSharedToolbar();
  const [busy, setBusy] = useState(false);

  if (!canWrite) return <div />;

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
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onOpen("font")}
          aria-label={M.typography}
          aria-expanded={popover === "font"}
          title={M.typography}
          className="flex h-mini items-center gap-1 rounded-lg px-2 font-medium text-slate-700 transition-colors hover:bg-slate-200/60 dark:text-slate-200 dark:hover:bg-slate-800"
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
            className="nb-glass nb-pop z-(--z-dropdown) w-60 space-y-3 rounded-2xl p-3"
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
                    className={`${family} min-h-6 rounded-lg border py-1.5 transition-colors ${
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
                      className={`min-h-6 rounded-lg border py-1.5 transition-colors disabled:opacity-40 ${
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
                    className={`min-h-6 rounded-lg border py-1 tabular-nums transition-colors ${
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
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onComment(window.getSelection()?.toString().trim().slice(0, 400) ?? "")}
        aria-label={M.commentOnSelection}
        title={M.commentOnSelection}
        className="flex h-mini w-mini items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800"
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
          aria-expanded={popover === "insert"}
          title={M.insertHint}
          data-testid="note-insert"
          className="flex min-h-mini items-center gap-1 rounded-lg px-2.5 font-medium text-slate-800 transition-colors hover:bg-slate-200/60 dark:text-slate-100 dark:hover:bg-slate-800"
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
            className="nb-glass nb-pop z-(--z-dropdown) w-72 space-y-3 rounded-2xl p-3.5"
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
              <button
                type="button"
                onClick={() => {
                  onOpenTemplates();
                  onOpen("insert");
                }}
                className="rounded-xl bg-slate-100/80 px-2.5 py-2 text-left font-medium text-slate-700 transition-colors hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {M.template}
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveAsTemplate();
                  onOpen("insert");
                }}
                className="col-span-2 rounded-xl bg-slate-100/80 px-2.5 py-2 text-left font-medium text-slate-700 transition-colors hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {pageTemplatesMessages.saveFromPage}
              </button>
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
  const otherTabs = sections.filter((s) => s.NoteSectionId !== activeSectionId);
  return (
    // ml-auto keeps the page switcher at the right even when the strip wraps onto another row,
    // so its popover opens over the sheet and never off the edge of the column.
    <div className="relative ml-auto flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => onStepPage(-1)}
        disabled={pageIndex <= 0}
        aria-label={M.previousPage}
        title={M.previousPage}
        className="inline-flex size-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/50 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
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
        aria-expanded={popover === "pages"}
        className="inline-flex min-h-6 items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium tabular-nums text-slate-600 transition-colors hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800"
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
        aria-label={M.nextPage}
        title={M.nextPage}
        className="inline-flex size-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/50 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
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
          className="nb-glass nb-pop z-(--z-dropdown) w-64 space-y-3 rounded-2xl p-3 text-xs"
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
                className="inline-flex min-h-6 items-center px-1.5 text-[11px] font-semibold text-brand-600 hover:underline disabled:opacity-40 dark:text-brand-400"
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
                disabled={!activePage}
                title={M.deletePage}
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
                disabled={!activePage || otherTabs.length === 0}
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
                {otherTabs.map((s) => (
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
