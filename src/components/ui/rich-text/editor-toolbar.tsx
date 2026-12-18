"use client";

import { type Editor, useEditorState } from "@tiptap/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRecentShapes } from "@/components/ui/markup/markup-board";
import { usePageCanvas } from "@/components/ui/markup/page-canvas-context";
import { ShapeGallery } from "@/components/ui/markup/shape-gallery";
import { Menu, MenuButton } from "@/components/ui/menu";
import {
  DEFAULT_HIGHLIGHT,
  HEADING_LEVELS,
  type HeadingLevel,
  type NumberingType,
} from "@/lib/rich-text/formats";
import { galleryItem, type GalleryItem } from "@/lib/markup/shape-catalogue";
import { actions as actionsMessages } from "@/lib/messages/common";
import { richText as richTextMessages } from "@/lib/messages/notes";
import {
  AlignIcon,
  BulletListIcon,
  ChecklistIcon,
  ClearFormattingIcon,
  FormatPainterIcon,
  IndentIcon,
  LinkIcon,
  OrderedListIcon,
  OutdentIcon,
  RedoIcon,
  TableIcon,
  UndoIcon,
} from "./icons";
import { innermostList } from "./format-extensions";
import { copyFormat, type PaintedFormat, paintFormat } from "./format-painter";
import {
  FONT_FAMILIES,
  FONT_SIZES_PT,
  primaryFontFamily,
  rovingIndex,
  withCurrentOption,
} from "./toolbar-model";
import {
  HighlightMenu,
  InsertMenu,
  NumberingMenu,
  ShadingMenu,
  TextColorMenu,
  toolbarButtonClass as buttonClass,
} from "./toolbar-menus";
import { ToolbarHint } from "@/components/ui/toolbar-hint";

const t = richTextMessages;

const ALIGNMENTS = [
  { value: "left", label: t.alignLeft, shortcut: "Control+Shift+L" },
  { value: "center", label: t.alignCenter, shortcut: "Control+Shift+E" },
  { value: "right", label: t.alignRight, shortcut: "Control+Shift+R" },
  { value: "justify", label: t.alignJustify, shortcut: "Control+Shift+J" },
] as const;

const HEADING_LABELS: Record<HeadingLevel, string> = {
  2: t.heading2,
  3: t.heading3,
  4: t.heading4,
  5: t.heading5,
  6: t.heading6,
};
const HEADINGS = HEADING_LEVELS.map((level) => ({ level, label: HEADING_LABELS[level] }));

const FONT_SIZE_OPTIONS = FONT_SIZES_PT.map((pt) => `${pt}pt`);

// Toolbar stops: buttons and selects; items inside a menu or the shapes gallery are filtered out
// below (each moves through its own).
const ITEMS = "button, select";
const POPUPS = '[role="menu"], [role="dialog"]';

const selectClass =
  "min-h-control shrink-0 cursor-pointer rounded-md border border-line bg-surface px-2 text-sm text-ink";

/**
 * Formatting toolbar (ARIA toolbar pattern): one tab stop, arrows/Home/End
 * move between controls. Buttons keep the editor focused on mouse use
 * (mousedown is cancelled) and stay focused on keyboard use, so several
 * formats can be applied in a row. aria-disabled, not disabled, keeps every
 * control reachable. Selects apply on change; a pointer pick returns focus to
 * the text, as Word does.
 */
export function EditorToolbar({
  editor,
  onOpenLink,
  inline = false,
}: {
  editor: Editor;
  onOpenLink: () => void;
  inline?: boolean;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const activeIndex = useRef(0);
  const pointerPick = useRef(false);
  const [painter, setPainter] = useState<PaintedFormat | null>(null);

  // An armed painter applies to the next mouse selection or clicked word, or
  // to a Shift+arrow selection, then disarms; Escape disarms it.
  useEffect(() => {
    if (!painter) return;
    const dom = editor.view.dom;
    const paint = () => {
      editor
        .chain()
        .command(({ tr }) => (paintFormat(tr, painter), true))
        .run();
      setPainter(null);
    };
    let pending: ReturnType<typeof setTimeout> | undefined;
    const later = (run: () => void) => {
      clearTimeout(pending);
      pending = setTimeout(run, 0);
    };
    const onMouseUp = () => later(paint);
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPainter(null);
      else if (event.key === "Shift") later(() => !editor.state.selection.empty && paint());
    };
    dom.addEventListener("mouseup", onMouseUp);
    dom.addEventListener("keyup", onKeyUp);
    return () => {
      clearTimeout(pending);
      dom.removeEventListener("mouseup", onMouseUp);
      dom.removeEventListener("keyup", onKeyUp);
    };
  }, [editor, painter]);

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const style = e.getAttributes("textStyle") as { fontFamily?: string; fontSize?: string };
      const inner = innermostList(e.state.selection.$from);
      const list = (inner?.node.type.name === "orderedList" ? inner.node.attrs : null) as {
        type?: NumberingType | null;
        start?: number;
      } | null;
      const cell = e.isActive("tableHeader")
        ? e.getAttributes("tableHeader")
        : e.getAttributes("tableCell");
      return {
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        bulletList: e.isActive("bulletList"),
        orderedList: e.isActive("orderedList"),
        checklist: e.isActive("checklist"),
        listType: list ? (list.type ?? "1") : null,
        listStart: list?.start ?? 1,
        textColor: (e.getAttributes("textColor").color as string | undefined) ?? null,
        highlight: e.isActive("highlight")
          ? ((e.getAttributes("highlight").color as string | undefined) ?? DEFAULT_HIGHLIGHT)
          : null,
        shade: (cell.shade as string | undefined) ?? null,
        canIndent: e.can().indent(),
        canOutdent: e.can().outdent(),
        heading: HEADINGS.find((h) => e.isActive("heading", { level: h.level }))?.level ?? 0,
        align: ALIGNMENTS.find((a) => e.isActive({ textAlign: a.value }))?.value ?? "left",
        fontFamily: primaryFontFamily(style.fontFamily),
        fontSize: style.fontSize ?? "",
        link: e.isActive("link"),
        inTable: e.isActive("table"),
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
      };
    },
  });

  const items = () =>
    Array.from(toolbarRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []).filter(
      (el) => !el.closest(POPUPS),
    );
  const controlOf = useCallback((target: EventTarget | null) => {
    const control = target instanceof Element ? target.closest<HTMLElement>(ITEMS) : null;
    return control && !control.closest(POPUPS) && toolbarRef.current?.contains(control)
      ? control
      : null;
  }, []);

  // Roving tabindex, set on the DOM: the controls carry no tabIndex prop, so
  // React never resets it on re-render.
  const applyTabStops = () => {
    const list = items();
    const active = Math.min(activeIndex.current, list.length - 1);
    list.forEach((el, i) => (el.tabIndex = i === active ? 0 : -1));
  };
  useLayoutEffect(applyTabStops);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || target.closest(POPUPS)) return;
    const list = items();
    const next = rovingIndex(list.indexOf(target), event.key, list.length);
    if (next === null) return;
    event.preventDefault();
    activeIndex.current = next;
    applyTabStops();
    list[next]?.focus();
  };

  const onFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const index = items().indexOf(event.target as HTMLElement);
    if (index < 0) return;
    activeIndex.current = index;
    applyTabStops();
  };

  /** After a select change: back to the text when picked with the pointer. */
  const afterPick = () => {
    if (pointerPick.current) editor.commands.focus();
    pointerPick.current = false;
  };
  const selectEvents = {
    onPointerDown: () => (pointerPick.current = true),
    onKeyDown: () => (pointerPick.current = false),
  };

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={t.toolbar}
      className={
        inline
          ? "contents"
          : "sticky top-[var(--editor-toolbar-top,0px)] z-10 flex flex-wrap items-center gap-1 rounded-t-md border-b border-line bg-surface p-1"
      }
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      <ToolButton
        label={actionsMessages.undo}
        shortcut="Control+Z"
        disabled={!state.canUndo}
        onRun={() => editor.chain().undo().run()}
      >
        <UndoIcon />
      </ToolButton>
      <ToolButton
        label={t.redo}
        shortcut="Control+Y Control+Shift+Z"
        disabled={!state.canRedo}
        onRun={() => editor.chain().redo().run()}
      >
        <RedoIcon />
      </ToolButton>
      <Divider />

      <select
        aria-label={t.textStyle}
        className={selectClass}
        value={state.heading}
        {...selectEvents}
        onChange={(event) => {
          const level = Number(event.target.value) as 0 | HeadingLevel;
          if (level === 0) editor.chain().setParagraph().run();
          else editor.chain().setHeading({ level }).run();
          afterPick();
        }}
      >
        <option value={0}>{t.paragraph}</option>
        {HEADINGS.map((h) => (
          <option key={h.level} value={h.level}>
            {h.label}
          </option>
        ))}
      </select>
      <select
        aria-label={t.fontFamily}
        className={`${selectClass} w-36`}
        value={state.fontFamily}
        {...selectEvents}
        onChange={(event) => {
          const family = event.target.value;
          if (family) editor.chain().setFontFamily(family).run();
          else editor.chain().unsetFontFamily().run();
          afterPick();
        }}
      >
        <option value="">{t.defaultFont}</option>
        {withCurrentOption(FONT_FAMILIES, state.fontFamily).map((family) => (
          <option key={family} value={family} style={{ fontFamily: family }}>
            {family}
          </option>
        ))}
      </select>
      <select
        aria-label={t.fontSize}
        className={selectClass}
        value={state.fontSize}
        {...selectEvents}
        onChange={(event) => {
          const size = event.target.value;
          if (size) editor.chain().setFontSize(size).run();
          else editor.chain().unsetFontSize().run();
          afterPick();
        }}
      >
        <option value="">{t.defaultSize}</option>
        {withCurrentOption(FONT_SIZE_OPTIONS, state.fontSize).map((size) => (
          <option key={size} value={size}>
            {size.replace(/pt$/, "")}
          </option>
        ))}
      </select>
      <Divider />

      <ToolButton
        label={t.bold}
        shortcut="Control+B"
        pressed={state.bold}
        onRun={() => editor.chain().toggleBold().run()}
      >
        <span aria-hidden="true" className="font-bold">
          B
        </span>
      </ToolButton>
      <ToolButton
        label={t.italic}
        shortcut="Control+I"
        pressed={state.italic}
        onRun={() => editor.chain().toggleItalic().run()}
      >
        <span aria-hidden="true" className="font-serif italic">
          I
        </span>
      </ToolButton>
      <ToolButton
        label={t.underline}
        shortcut="Control+U"
        pressed={state.underline}
        onRun={() => editor.chain().toggleUnderline().run()}
      >
        <span aria-hidden="true" className="underline">
          U
        </span>
      </ToolButton>
      <ToolButton
        label={t.strike}
        shortcut="Control+Shift+X"
        pressed={state.strike}
        onRun={() => editor.chain().toggleStrike().run()}
      >
        <span aria-hidden="true" className="line-through">
          S
        </span>
      </ToolButton>
      <TextColorMenu editor={editor} current={state.textColor} />
      <HighlightMenu editor={editor} current={state.highlight} />
      <Divider />

      <ToolButton
        label={t.bulletList}
        shortcut="Control+Shift+8"
        pressed={state.bulletList}
        onRun={() => editor.chain().toggleBulletList().run()}
      >
        <BulletListIcon />
      </ToolButton>
      <ToolButton
        label={t.orderedList}
        shortcut="Control+Shift+7"
        pressed={state.orderedList}
        onRun={() => editor.chain().toggleOrderedList().run()}
      >
        <OrderedListIcon />
      </ToolButton>
      <ToolButton
        label={t.checklist}
        shortcut="Control+Shift+9"
        pressed={state.checklist}
        onRun={() => editor.chain().toggleChecklist().run()}
      >
        <ChecklistIcon />
      </ToolButton>
      <NumberingMenu editor={editor} current={state.listType} start={state.listStart} />
      <ToolButton
        label={t.outdent}
        shortcut="Control+Shift+M"
        disabled={!state.canOutdent}
        onRun={() => editor.chain().outdent().run()}
      >
        <OutdentIcon />
      </ToolButton>
      <ToolButton
        label={t.indent}
        shortcut="Control+M"
        disabled={!state.canIndent}
        onRun={() => editor.chain().indent().run()}
      >
        <IndentIcon />
      </ToolButton>
      <Divider />

      {ALIGNMENTS.map((a) => (
        <ToolButton
          key={a.value}
          label={a.label}
          shortcut={a.shortcut}
          pressed={state.align === a.value}
          onRun={() => editor.chain().setTextAlign(a.value).run()}
        >
          <AlignIcon align={a.value} />
        </ToolButton>
      ))}
      <Divider />

      <ToolButton label={t.link} shortcut="Control+K" pressed={state.link} onRun={onOpenLink}>
        <LinkIcon />
      </ToolButton>
      <Menu
        label={t.table}
        trigger={<TableIcon />}
        triggerClassName={buttonClass}
        testId="rich-text-table-menu"
      >
        {state.inTable ? (
          <>
            <MenuButton onClick={() => editor.chain().focus().addRowBefore().run()}>
              {t.addRowBefore}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().addRowAfter().run()}>
              {t.addRowAfter}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().deleteRow().run()}>
              {t.deleteRow}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().addColumnBefore().run()}>
              {t.addColumnBefore}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().addColumnAfter().run()}>
              {t.addColumnAfter}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().deleteColumn().run()}>
              {t.deleteColumn}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
              {t.toggleHeaderRow}
            </MenuButton>
            <MenuButton onClick={() => editor.chain().focus().deleteTable().run()}>
              {t.deleteTable}
            </MenuButton>
          </>
        ) : (
          <MenuButton
            onClick={() =>
              editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            }
          >
            {t.insertTable}
          </MenuButton>
        )}
      </Menu>
      {state.inTable ? <ShadingMenu editor={editor} current={state.shade} /> : null}
      <InsertMenu editor={editor} />
      <ShapesButton editor={editor} />
      <Divider />

      <ToolButton
        label={t.formatPainter}
        pressed={painter !== null}
        onRun={() => setPainter(painter ? null : copyFormat(editor.state))}
      >
        <FormatPainterIcon />
      </ToolButton>
      <ToolButton
        label={t.clearFormatting}
        onRun={() =>
          editor
            .chain()
            .unsetAllMarks()
            .clearNodes()
            .unsetTextAlign()
            .updateAttributes("paragraph", { indent: 0 })
            .run()
        }
      >
        <ClearFormattingIcon />
      </ToolButton>
      <ToolbarHint toolbar={toolbarRef} controlOf={controlOf} />
    </div>
  );
}

function ToolButton({
  label,
  shortcut,
  pressed,
  disabled = false,
  onRun,
  children,
}: {
  label: string;
  shortcut?: string;
  /** Toggle state; omit for one-shot actions. */
  pressed?: boolean;
  disabled?: boolean;
  onRun: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={shortcut}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      className={buttonClass}
      // Keep the text selection and focus in the editor on mouse use.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (!disabled) onRun();
      }}
    >
      {children}
    </button>
  );
}

/**
 * The shape gallery of the picture editor (ADR-0087), to put a shape or a line into the text: into
 * the drawing that is selected, onto the page of a notebook (ADR-0095), or a new drawing at the
 * cursor (ADR-0088), which then takes the
 * keys with the new shape selected.
 */
function ShapesButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [recent, remember] = useRecentShapes();
  const page = usePageCanvas();
  const [current, setCurrent] = useState<GalleryItem>(() => galleryItem("shape:rect")!);
  return (
    <ShapeGallery
      current={current}
      active={false}
      recent={recent}
      open={open}
      onOpenChange={setOpen}
      onPick={(item) => {
        remember(item.key);
        setCurrent(item);
        // On a notes page the shape goes on the page itself, not into a drawing of its own.
        if (page && !editor.isActive("drawing")) page.pick(item);
        else editor.chain().focus().insertDrawingShape(item).run();
      }}
      className={buttonClass}
      withTools={false}
      showLabel={false}
      triggerShortcut={null}
      testId="rich-text-shapes"
    />
  );
}

function Divider() {
  return <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-line" />;
}
