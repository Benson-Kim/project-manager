import { Extension, Mark, isNodeSelection, markPasteRule } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import StarterKit from "@tiptap/starter-kit";
import { HEADING_LEVELS } from "@/lib/rich-text/formats";
import { IMAGE_MIN_WIDTH, isAllowedImageSrc, stepImageWidth } from "@/lib/rich-text/images";
import {
  isAllowedLinkHref,
  isAllowedLocalPath,
  LOCAL_PATH_LINK_ATTRIBUTES,
  localPathPasteRanges,
} from "@/lib/rich-text/links";
import { CheckList, CheckListItem } from "./checklist-extensions";
import { Drawing } from "./drawing-node";
import { Mention } from "./mention-extensions";
import { NamedHighlight, PageBreak, RichTextFormats, TextColorMark } from "./format-extensions";
import { TypedLinks } from "./typed-links";

/** Word's Ctrl+Shift+X strikethrough, next to Tiptap's own Ctrl+Shift+S. */
const WordShortcuts = Extension.create({
  name: "wordShortcuts",
  addKeyboardShortcuts() {
    return { "Mod-Shift-x": () => this.editor.commands.toggleStrike() };
  },
});

/** A local folder link (ADR-0075): an <a> with data-local-path and never an href. */
export const LocalPathMark = Mark.create({
  name: "localPath",
  inclusive: false,
  excludes: "link",
  addAttributes() {
    return {
      path: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-local-path"),
        renderHTML: (attributes) => ({ "data-local-path": attributes.path }),
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "a[data-local-path]",
        getAttrs: (element) =>
          !element.hasAttribute("href") &&
          isAllowedLocalPath(element.getAttribute("data-local-path") ?? "")
            ? null
            : false,
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["a", { ...HTMLAttributes, ...LOCAL_PATH_LINK_ATTRIBUTES }, 0];
  },
  /** Pasting a folder path makes the link, which is how the path reaches a note (ADR-0075). */
  addPasteRules() {
    return [
      markPasteRule({
        find: (text) => localPathPasteRanges(text),
        type: this.type,
        getAttributes: (match) => ({ path: match[0] ?? null }),
      }),
    ];
  },
});

/** The width a picture may take: the editor's text column, where its drag handles stop too. */
function availableWidth(surface: HTMLElement): number {
  const style = surface.ownerDocument.defaultView?.getComputedStyle(surface);
  const padding = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0;
  return Math.max(0, surface.clientWidth - (Number.isFinite(padding) ? padding : 0));
}

/**
 * Resizing a picture without a mouse (ADR-0078): the drag handles need one, so a selected picture
 * grows and shrinks with Ctrl/Cmd+Shift+Arrow, keeping the proportions it is shown at.
 */
export const PictureResizeKeys = Extension.create({
  name: "pictureResizeKeys",
  addKeyboardShortcuts() {
    const resize = (grow: boolean) => () => {
      const { selection } = this.editor.state;
      if (!isNodeSelection(selection) || selection.node.type.name !== "image") return false;
      const dom = this.editor.view.nodeDOM(selection.from);
      const element = dom instanceof HTMLElement ? dom : null;
      const picture =
        element instanceof HTMLImageElement ? element : (element?.querySelector("img") ?? null);
      if (!picture) return false;
      const width = picture.offsetWidth;
      const height = picture.offsetHeight;
      if (width < 1 || height < 1) return false;
      const next = stepImageWidth(width, grow, availableWidth(this.editor.view.dom));
      if (next === width) return false;
      // The drag writes this itself as it goes; a keystroke has to, or the picture waits for a reload.
      picture.style.width = `${next}px`;
      return this.editor.commands.updateAttributes("image", {
        width: next,
        height: Math.max(1, Math.round((next * height) / width)),
      });
    };
    return { "Mod-Shift-ArrowRight": resize(true), "Mod-Shift-ArrowLeft": resize(false) };
  },
});

/**
 * The editor's schema (ADR-0025 table, ADR-0041 formats). Everything it can
 * produce is on the sanitiser's allow-list; code and code blocks are off
 * because neither the toolbar nor the sanitiser carries them. Headings are
 * h2-h6: the page owns h1.
 */
const SafeImage = Image.extend({
  addInputRules() {
    return [];
  },
  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (dom) => {
          if (typeof HTMLElement === "undefined" || !(dom instanceof HTMLElement)) return false;
          const src = dom.getAttribute("src") ?? undefined;
          return isAllowedImageSrc(src) ? null : false;
        },
      },
    ];
  },
});

export const richTextExtensions = [
  LocalPathMark,
  CheckList,
  CheckListItem,
  Mention,
  StarterKit.configure({
    // Inline code is a format a page may need; a code block is a whole surface this app does not
    // keep (ADR-0084 §2.6).
    codeBlock: false,
    heading: { levels: [...HEADING_LEVELS] },
    link: {
      openOnClick: false,
      autolink: true,
      defaultProtocol: "https",
      isAllowedUri: (url) => isAllowedLinkHref(url),
      HTMLAttributes: { rel: "noopener noreferrer", target: null },
    },
  }),
  TextStyle,
  FontFamily,
  FontSize,
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  SafeImage.configure({
    allowBase64: false,
    resize: {
      enabled: true,
      directions: ["top-left", "top-right", "bottom-left", "bottom-right"],
      minWidth: IMAGE_MIN_WIDTH,
      alwaysPreserveAspectRatio: true,
    },
  }),
  TextColorMark,
  NamedHighlight,
  PageBreak,
  Drawing,
  RichTextFormats,
  WordShortcuts,
  PictureResizeKeys,
  TypedLinks,
];
