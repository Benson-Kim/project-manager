import { describe, expect, it, vi } from "vitest";
import {
  EDITOR_PICTURE_FETCH_ERROR,
  keepPastedWords,
  mayTakeFocus,
  editorProblem,
  refuseFileDrop,
  returnFocus,
  urlNamingBoard,
} from "../components/board-input";
import { messages } from "@/lib/messages";

const page = (dialog: boolean) => ({ querySelector: () => (dialog ? {} : null) });
const drop = (types: string[]) => ({
  dataTransfer: { types },
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
});

describe("the board taking the keyboard", () => {
  it("does so when it can be drawn on and no dialog is open", () => {
    expect(mayTakeFocus(false, page(false))).toBe(true);
    expect(mayTakeFocus(true, page(false))).toBe(false);
    expect(mayTakeFocus(false, page(true))).toBe(false);
  });
});

describe("the board getting the keyboard back", () => {
  const focusedOn = (byKeyboard: boolean) => ({ matches: () => byKeyboard }) as unknown as Element;
  const boardWith = (focus: () => void) =>
    ({ querySelector: () => ({ focus }) }) as unknown as HTMLElement;

  it("takes it after a tool was clicked", () => {
    const focus = vi.fn();
    returnFocus(boardWith(focus), focusedOn(false));
    returnFocus(boardWith(focus), null);
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("leaves it with someone using the tools by keyboard", () => {
    const focus = vi.fn();
    returnFocus(boardWith(focus), focusedOn(true));
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("words pasted with a picture that is only a web link", () => {
  const ORIGIN = "http://localhost:3000";
  const paste = (
    pictures: string[],
    { plain = "Notes", words = "Notes", files = 0 } = {},
    html = "<p>",
  ) => {
    const data: Record<string, string> = { "text/plain": plain, "text/html": html };
    const clipboard = { files: { length: files }, getData: (type: string) => data[type] ?? "" };
    const leftOut = vi.fn();
    keepPastedWords(clipboard, ORIGIN, leftOut, () => ({ words, pictures }));
    return { clipboard, leftOut };
  };

  it("leaves the editor the words, and says once that the picture was left out", () => {
    const { clipboard, leftOut } = paste(["https://example.com/a.png"]);
    expect(leftOut).not.toHaveBeenCalled();
    expect(clipboard.getData("text/html")).toBe("");
    expect(clipboard.getData("text/html")).toBe("");
    expect(clipboard.getData("text/plain")).toBe("Notes");
    expect(leftOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a picture file is there too", paste(["https://example.com/a.png"], { files: 1 })],
    ["there are no words", paste(["https://example.com/a.png"], { words: " " })],
    ["there is no plain text", paste(["https://example.com/a.png"], { plain: "" })],
    ["there is no web picture", paste(["data:image/png;base64,QUJD"])],
    ["a picture can be fetched from here", paste([`${ORIGIN}/a.png`])],
  ])("leaves the paste alone when %s", (_case, { clipboard, leftOut }) => {
    expect(clipboard.getData("text/html")).toBe("<p>");
    expect(leftOut).not.toHaveBeenCalled();
  });
});

describe("a drop on a board that is only viewed", () => {
  it("stops files before the editor sees them", () => {
    const event = drop(["Files"]);
    refuseFileDrop(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it("lets other drops through", () => {
    const event = drop(["text/plain"]);
    refuseFileDrop(event);
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });
});

describe("the editor's messages", () => {
  it("says what to do when a picture could not be fetched", () => {
    expect(editorProblem(EDITOR_PICTURE_FETCH_ERROR)).toBe(messages.whiteboard.picturePasteFailed);
  });

  it("passes on every other message as it is", () => {
    expect(editorProblem("Unsupported file type.")).toBe("Unsupported file type.");
  });

  it("leaves to the editor what is not plain text, and says nothing when there is no message", () => {
    expect(editorProblem({ type: "div" })).toBeNull();
    expect(editorProblem("")).toBeNull();
    expect(editorProblem(null)).toBeNull();
  });
});

describe("the address naming the open board", () => {
  const at = "http://app.test/projects/2/whiteboard";

  it("adds the board, keeping what else is there", () => {
    expect(urlNamingBoard(at, 4)).toBe("/projects/2/whiteboard?board=4");
    expect(urlNamingBoard(`${at}?q=a&board=9#top`, 4)).toBe(
      "/projects/2/whiteboard?q=a&board=4#top",
    );
  });

  it("is left alone when it already names it", () => {
    expect(urlNamingBoard(`${at}?board=4`, 4)).toBeNull();
  });

  it("keeps another board of the same project while it loads, and replaces an unknown one", () => {
    expect(urlNamingBoard(at, 10, [10, 11])).toBe("/projects/2/whiteboard?board=10");
    expect(urlNamingBoard(`${at}?board=999`, 10, [10, 11])).toBe("/projects/2/whiteboard?board=10");
    expect(urlNamingBoard(`${at}?board=10`, 10, [10, 11])).toBeNull();
    expect(urlNamingBoard(`${at}?board=11`, 10, [10, 11])).toBeNull();
  });
});
