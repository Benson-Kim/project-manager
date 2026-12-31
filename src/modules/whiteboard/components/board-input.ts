import { DIALOG } from "@/components/shell/save-work";
import { whiteboard as M } from "@/lib/messages/diagrams";

/** What the editor says when pasted web content only links to its picture. */
export const EDITOR_PICTURE_FETCH_ERROR = "Failed to fetch image.";

/** What to tell the user for the editor's message, or null when the editor shows it itself. */
export const editorProblem = (message: unknown): string | null => {
  if (typeof message !== "string" || !message) return null;
  return message === EDITOR_PICTURE_FETCH_ERROR ? M.picturePasteFailed : message;
};

type Clipboard = { files: { length: number }; getData: (type: string) => string };
type Pasted = { words: string; pictures: readonly string[] };

const readPastedHtml = (html: string): Pasted => {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return {
    words: body.textContent ?? "",
    pictures: Array.from(body.querySelectorAll("img"), (image) => image.getAttribute("src") ?? ""),
  };
};

const isElsewhere = (address: string, origin: string) =>
  URL.canParse(address) && new URL(address).origin !== origin;

/**
 * The editor drops the words pasted with a picture it has to fetch, and the page may fetch nothing
 * from elsewhere. Hiding the formatted form of the clipboard leaves it the plain words.
 * `onPictureLeftOut` runs when the editor asks for that form, so not for a paste it ignores.
 */
export function keepPastedWords(
  clipboard: Clipboard,
  origin: string,
  onPictureLeftOut: () => void,
  readHtml: (html: string) => Pasted = readPastedHtml,
): void {
  if (clipboard.files.length > 0 || !clipboard.getData("text/plain").trim()) return;
  const html = clipboard.getData("text/html");
  if (!html) return;
  const { words, pictures } = readHtml(html);
  const linked = pictures.filter((address) => address.startsWith("http"));
  if (!words.trim() || linked.length === 0) return;
  if (!linked.every((address) => isElsewhere(address, origin))) return;
  const read = clipboard.getData.bind(clipboard);
  let told = false;
  Object.defineProperty(clipboard, "getData", {
    configurable: true,
    value: (type: string) => {
      if (type !== "text/html") return read(type);
      if (!told) onPictureLeftOut();
      told = true;
      return "";
    },
  });
}

/** A board that can be drawn on takes the keyboard as it opens, unless a dialog has it. */
export const mayTakeFocus = (
  readOnly: boolean,
  page: { querySelector: (selectors: string) => unknown },
) => !readOnly && !page.querySelector(DIALOG);

/**
 * Gives the board the keyboard back after a tool was clicked, so paste and undo reach it. Someone
 * using the tools by keyboard keeps their place.
 */
export function returnFocus(board: HTMLElement | null, focused: Element | null): void {
  if (focused?.matches(":focus-visible")) return;
  board?.querySelector<HTMLElement>(".excalidraw")?.focus({ preventScroll: true });
}

/** Keeps dropped files away from the editor, which takes them even when it is only for viewing. */
export function refuseFileDrop(event: {
  dataTransfer: { types: readonly string[] };
  preventDefault: () => void;
  stopPropagation: () => void;
}): void {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
}

/** The address with the open board in it, or null when it already names one of this project's boards. */
export function urlNamingBoard(
  href: string,
  whiteboardId: number,
  knownBoardIds?: readonly number[],
): string | null {
  const url = new URL(href);
  const current = url.searchParams.get("board");
  if (current === String(whiteboardId)) return null;
  if (current && knownBoardIds?.some((id) => String(id) === current)) return null;
  url.searchParams.set("board", String(whiteboardId));
  return url.pathname + url.search + url.hash;
}
