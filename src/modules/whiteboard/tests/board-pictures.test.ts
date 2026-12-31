import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardPictures, LONGEST_PAUSE_MS, type PictureEditor } from "../components/board-pictures";
import { toBoardScene, type SceneElement } from "../components/excalidraw-scene";
import { copyPicturesTo, fromDataUrl, storePicture } from "../components/picture-files";
import { messages } from "@/lib/messages";
import { namesItsFile } from "../model/pictures";
import { EMPTY_BOARD_SCENE } from "../model/scene";

const BOARD = 7;
const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
const image = (id: string, fileId: string | null): SceneElement => ({
  id,
  version: 1,
  type: "image",
  fileId,
});
const picture = () => new File(["x"], "plan.png", { type: "image/png" });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = (status: number, code: string, message: string) =>
  reply({ ok: false, error: { code, message } }, status);
const bytes = () => new Response(new Blob(["bytes"], { type: "image/png" }));

const fetching = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const uploads = () => fetching.mock.calls.filter(([, init]) => init?.method === "POST");
let nextId = 50;
const accept = () => reply({ ok: true, data: { FileAttachmentId: nextId++ } }, 201);

beforeEach(() => {
  vi.useFakeTimers();
  nextId = 50;
  fetching.mockReset();
  fetching.mockImplementation(async (url, init) => (init?.method === "POST" ? accept() : bytes()));
  vi.stubGlobal("fetch", fetching);
  vi.stubGlobal(
    "FileReader",
    class {
      result = "";
      onload = () => {};
      readAsDataURL() {
        this.result = PIXEL;
        queueMicrotask(() => this.onload());
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (milliseconds = 0) => vi.advanceTimersByTimeAsync(milliseconds);

function open(
  elements: SceneElement[],
  held: Record<string, { dataURL: string }> = {},
  canEdit = true,
) {
  const state = {
    elements,
    files: { ...held },
    canEdit,
    problems: [] as string[],
    unsaved: false,
    adding: false,
    reports: 0,
  };
  const editor: PictureEditor = {
    elements: () => state.elements,
    files: () => state.files,
    // The editor keeps the first bytes it is given for an id.
    addFile: (file) => void (state.files[file.id] ??= { dataURL: file.dataURL }),
    replace: (next) => void (state.elements = [...next]),
    report: () => void (state.reports += 1),
    unsaved: (value) => void (state.unsaved = value),
    adding: (value) => void (state.adding = value),
  };
  const board = new BoardPictures(
    BOARD,
    editor,
    () => state.canEdit,
    (message) => state.problems.push(message),
  );
  return { state, board };
}

describe("storePicture", () => {
  it("uploads to the board and names the stored file", async () => {
    expect(await storePicture(BOARD, picture())).toBe("wb-7-50");
    expect(fetching.mock.calls[0]![0]).toContain("owner=whiteboard&ownerId=7&name=plan.png");
  });

  it("names a picture that has only its bytes", async () => {
    await storePicture(BOARD, new Blob(["x"], { type: "image/jpeg" }));
    expect(fetching.mock.calls[0]![0]).toContain("name=picture.jpg");
  });

  it("refuses an SVG before sending it, for good", async () => {
    const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
    await expect(storePicture(BOARD, svg)).rejects.toMatchObject({
      message: messages.attachments.errors.svgNotAllowed,
      permanent: true,
    });
    expect(fetching).not.toHaveBeenCalled();
  });

  it.each([
    ["an SVG with no type, by its name", new File(["<svg/>"], "logo.SVG")],
    ["an SVG with no name, by its type", new Blob(["<svg/>"], { type: "image/svg+xml" })],
  ])("refuses %s", async (_case, svg) => {
    await expect(storePicture(BOARD, svg)).rejects.toMatchObject({
      message: messages.attachments.errors.svgNotAllowed,
    });
    expect(fetching).not.toHaveBeenCalled();
  });

  it("says it is adding only while the picture is being sent", async () => {
    const { state, board } = open([]);
    const kept = board.keep(picture());
    expect(state.adding).toBe(true);
    await kept;
    await wait();
    expect(state.adding).toBe(false);
  });

  it.each([
    [413, "VALIDATION", true],
    [415, "VALIDATION", true],
    [422, "VALIDATION", true],
    [422, "QUOTA_EXCEEDED", false],
    [429, "RATE_LIMITED", false],
    [503, "INTERNAL", false],
  ])("reads a %i %s refusal", async (status, code, permanent) => {
    fetching.mockResolvedValue(refusal(status, code, "No"));
    await expect(storePicture(BOARD, picture())).rejects.toMatchObject({ permanent });
  });

  it("says so when the app cannot be reached", async () => {
    fetching.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(storePicture(BOARD, picture())).rejects.toMatchObject({
      message: messages.attachments.errors.pictureNotSent,
      permanent: false,
    });
  });
});

describe("a new picture", () => {
  it("is held as the original before its id is answered", async () => {
    const { state, board } = open([image("a", null)]);
    const fileId = await board.keep(picture());
    expect(state.files[fileId]).toEqual({ dataURL: PIXEL });
  });

  it("counts as unsaved until the drawing naming it has been reported", async () => {
    let answer: (response: Response) => void = () => {};
    fetching.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { state, board } = open([image("a", null)]);
    const kept = board.keep(picture());
    let settled = false;
    void board.settled().then(() => (settled = true));
    await wait();
    expect([state.unsaved, settled, state.reports]).toEqual([true, false, 0]);

    answer(accept());
    await kept;
    await wait();
    expect([state.unsaved, settled, state.reports]).toEqual([false, true, 1]);
  });

  it("stops counting when the upload fails", async () => {
    fetching.mockResolvedValue(refusal(500, "INTERNAL", "Down"));
    const { state, board } = open([image("a", null)]);
    await expect(board.keep(picture())).rejects.toThrow(
      messages.whiteboard.pictureNotAdded("Down"),
    );
    expect(state.unsaved).toBe(false);
    await board.settled();
  });

  it("is refused without an upload on a board that is only viewed", async () => {
    const { board } = open([], {}, false);
    await expect(board.keep(picture())).rejects.toThrow(messages.whiteboard.readOnly);
    expect(fetching).not.toHaveBeenCalled();
  });

  it("is not reported by a board that has closed", async () => {
    const { state, board } = open([image("a", null)]);
    const kept = board.keep(picture());
    board.close();
    await kept;
    await wait();
    expect([state.reports, state.unsaved]).toEqual([0, false]);
  });
});

describe("a picture from another board or a file", () => {
  const foreign = () => open([image("a", "wb-9-3")], { "wb-9-3": { dataURL: PIXEL } });

  it("is stored with this one, once", async () => {
    const { state, board } = foreign();
    board.sync();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(1);
    expect(state.elements[0]).toMatchObject({ fileId: "wb-7-50", version: 2 });
    expect(state.files["wb-7-50"]).toEqual({ dataURL: PIXEL });
    expect([state.unsaved, state.reports]).toEqual([false, 1]);

    // Redo brings the first id back: the copy is already stored.
    state.elements = [image("a", "wb-9-3")];
    board.sync();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(1);
    expect(state.elements[0]!.fileId).toBe("wb-7-50");
  });

  it("is left alone for someone who may only look", async () => {
    const { state, board } = foreign();
    state.canEdit = false;
    board.sync();
    await board.settled();
    expect(fetching).not.toHaveBeenCalled();
    expect(state.unsaved).toBe(false);
  });

  it("goes one at a time", async () => {
    fetching.mockImplementation(() => new Promise(() => {}));
    const { board } = open([image("a", "one"), image("b", "two")], {
      one: { dataURL: PIXEL },
      two: { dataURL: PIXEL },
    });
    board.sync();
    board.sync();
    await wait();
    expect(uploads()).toHaveLength(1);
  });

  it("is kept and tried again after growing pauses, saying so once", async () => {
    fetching.mockImplementation(async () => refusal(429, "RATE_LIMITED", "Slow down."));
    const { state, board } = foreign();
    board.sync();
    await board.settled();
    expect(uploads()).toHaveLength(1);
    expect(state.adding).toBe(false);
    await wait(1_999);
    expect(uploads()).toHaveLength(1);
    await wait(1);
    expect(uploads()).toHaveLength(2);
    await wait(3_999);
    expect(uploads()).toHaveLength(2);
    await wait(1);
    expect(uploads()).toHaveLength(3);
    expect(state.elements[0]).toMatchObject({ fileId: "wb-9-3", version: 1 });
    expect(state.unsaved).toBe(true);
    expect(state.problems).toEqual([messages.whiteboard.pictureWaiting("Slow down.")]);

    fetching.mockImplementation(async () => accept());
    await wait(LONGEST_PAUSE_MS);
    expect(state.elements[0]!.fileId).toBe("wb-7-50");
    expect(state.unsaved).toBe(false);
  });

  it("is no longer tried once taken off the board", async () => {
    fetching.mockImplementation(async () => refusal(500, "INTERNAL", "Down"));
    const { state, board } = foreign();
    board.sync();
    await wait();
    state.elements = [{ ...image("a", "wb-9-3"), isDeleted: true }];
    board.sync();
    expect(state.unsaved).toBe(false);
    await wait(LONGEST_PAUSE_MS);
    expect(uploads()).toHaveLength(1);
  });

  it("is no longer tried once the board has closed", async () => {
    fetching.mockImplementation(async () => refusal(500, "INTERNAL", "Down"));
    const { board } = foreign();
    board.sync();
    await wait();
    board.close();
    await wait(LONGEST_PAUSE_MS * 2);
    expect(uploads()).toHaveLength(1);
  });

  it("is taken off, with the reason, when it can never be stored", async () => {
    fetching.mockResolvedValue(refusal(415, "VALIDATION", "Wrong type"));
    const { state, board } = foreign();
    board.sync();
    await board.settled();
    await wait(LONGEST_PAUSE_MS);
    expect(state.elements[0]!.isDeleted).toBe(true);
    expect(state.problems).toEqual(["Wrong type"]);
    expect(uploads()).toHaveLength(1);
    expect(state.unsaved).toBe(false);
  });
});

describe("a stored picture", () => {
  it("is fetched once, for a viewer too", async () => {
    const { state, board } = open([image("a", "wb-7-3"), image("b", "wb-7-3")], {}, false);
    board.sync();
    board.sync();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(1);
    expect(fetching.mock.calls[0]![0]).toBe("/api/files/3?owner=whiteboard&inline=1");
    expect(state.files["wb-7-3"]).toEqual({ dataURL: PIXEL });
  });

  it("is fetched again when the editor no longer has its bytes", async () => {
    const { state, board } = open([image("a", "wb-7-3")]);
    board.sync();
    await board.settled();
    delete state.files["wb-7-3"];
    board.sync();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(2);
    expect(state.files["wb-7-3"]).toEqual({ dataURL: PIXEL });
  });

  it("is tried again after a pause, saying so once", async () => {
    fetching.mockImplementation(async () => reply({}, 500));
    const { state, board } = open([image("a", "wb-7-3")]);
    board.sync();
    await board.settled();
    board.sync();
    expect(fetching).toHaveBeenCalledTimes(1);

    await wait(2_000);
    board.sync();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(2);
    expect(state.problems).toEqual([messages.whiteboard.pictureMissing]);
    expect(state.elements[0]!.isDeleted).toBeUndefined();
  });

  it("that fails along with others is reported once, and again after all have loaded", async () => {
    fetching.mockImplementation(async () => reply({}, 500));
    const { state, board } = open([image("a", "wb-7-3"), image("b", "wb-7-4")]);
    board.sync();
    await board.settled();
    expect(state.problems).toEqual([messages.whiteboard.pictureMissing]);

    fetching.mockImplementation(async () => bytes());
    await wait(10_000);
    expect(Object.keys(state.files)).toHaveLength(2);
    fetching.mockImplementation(async () => reply({}, 500));
    state.elements = [...state.elements, image("c", "wb-7-5")];
    board.sync();
    await board.settled();
    expect(state.problems).toHaveLength(2);
  });

  it("that is not there is not polled, only asked for after a change and a long pause", async () => {
    fetching.mockImplementation(async () => reply({}, 404));
    const { board } = open([image("a", "wb-7-3")]);
    board.sync();
    await board.settled();
    await wait(LONGEST_PAUSE_MS - 1);
    board.sync();
    expect(fetching).toHaveBeenCalledTimes(1);
    await wait(LONGEST_PAUSE_MS * 3);
    expect(fetching).toHaveBeenCalledTimes(1);
    board.sync();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it("is tried again with nothing drawn", async () => {
    fetching.mockImplementationOnce(async () => reply({}, 500));
    const { state, board } = open([image("a", "wb-7-3")], {}, false);
    board.sync();
    await board.settled();
    await wait(1_999);
    expect(fetching).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(fetching).toHaveBeenCalledTimes(2);
    expect(state.files["wb-7-3"]).toEqual({ dataURL: PIXEL });
    await wait(LONGEST_PAUSE_MS * 2);
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it("that failed with others is not asked for at the same instant again", async () => {
    fetching.mockImplementation(async () => reply({}, 500));
    const { board } = open([image("a", "wb-7-3"), image("b", "wb-7-4")]);
    board.sync();
    await board.settled();
    await wait(2_000);
    expect(fetching).toHaveBeenCalledTimes(3);
    await wait(1_000);
    expect(fetching).toHaveBeenCalledTimes(4);
  });

  it("is not tried again once the board has closed, until it opens again", async () => {
    fetching.mockImplementation(async () => reply({}, 500));
    const { board } = open([image("a", "wb-7-3")]);
    board.sync();
    await board.settled();
    board.close();
    await wait(LONGEST_PAUSE_MS * 2);
    expect(fetching).toHaveBeenCalledTimes(1);

    fetching.mockImplementation(async () => bytes());
    board.open();
    await board.settled();
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it("is not tried again once taken off the board", async () => {
    fetching.mockImplementation(async () => reply({}, 500));
    const { state, board } = open([image("a", "wb-7-3")]);
    board.sync();
    await board.settled();
    state.elements = [{ ...image("a", "wb-7-3"), isDeleted: true }];
    await wait(LONGEST_PAUSE_MS * 2);
    expect(fetching).toHaveBeenCalledTimes(1);
  });

  it("still uploading is not asked for", async () => {
    const { state, board } = open([image("a", null)]);
    board.sync();
    await board.settled();
    expect(fetching).not.toHaveBeenCalled();
    expect(state.elements[0]!.isDeleted).toBeUndefined();
  });
});

describe("copyPicturesTo", () => {
  const elements = [image("a", "wb-7-3"), image("b", "wb-7-3"), { id: "r", type: "rectangle" }];
  const scene = { ...EMPTY_BOARD_SCENE, elements };

  it("copies every picture once and points the scene at the copies", async () => {
    const copy = await copyPicturesTo(8, scene);
    expect(copy.elements.map((each) => each.fileId)).toEqual(["wb-8-50", "wb-8-50", undefined]);
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it("downloads nothing the screen already has", async () => {
    const { board } = open([], { "wb-7-3": { dataURL: PIXEL } });
    await copyPicturesTo(8, scene, { held: (fileId) => board.held(fileId) });
    expect(fetching).toHaveBeenCalledTimes(1);
    expect(uploads()).toHaveLength(1);
  });

  const many = (count: number) => ({
    ...EMPTY_BOARD_SCENE,
    elements: Array.from({ length: count }, (_, at) => image(`p${at}`, `wb-7-${at + 1}`)),
  });
  const held = () => picture();

  it("waits out the upload limit, saying so, and copies every picture", async () => {
    let room = 30;
    fetching.mockImplementation(async () => {
      if (room-- > 0) return accept();
      room = 30;
      return new Response(
        JSON.stringify({ ok: false, error: { code: "RATE_LIMITED", message: "Slow down." } }),
        { status: 429, headers: { "Retry-After": "20" } },
      );
    });
    const waits: [number, number][] = [];
    const copying = copyPicturesTo(8, many(45), {
      held,
      onWait: (done, total) => waits.push([done, total]),
    });
    await wait(19_999);
    expect(uploads()).toHaveLength(31);
    await wait(1);
    const copy = await copying;
    expect(waits).toEqual([[30, 45]]);
    expect(new Set(copy.elements.map((each) => each.fileId)).size).toBe(45);
    expect(copy.elements.every((each) => String(each.fileId).startsWith("wb-8-"))).toBe(true);
  });

  it("sends nothing twice when tried again after a failure", async () => {
    const copies = new Map<string, string>();
    fetching.mockImplementationOnce(async () => accept());
    fetching.mockImplementationOnce(async () => refusal(500, "INTERNAL", "Down"));
    await expect(copyPicturesTo(8, many(3), { held, copies })).rejects.toThrow("Down");
    const copy = await copyPicturesTo(8, many(3), { held, copies });
    expect(uploads()).toHaveLength(4);
    expect(copy.elements.map((each) => each.fileId)).toEqual(["wb-8-50", "wb-8-51", "wb-8-52"]);
  });

  it("leaves out a picture whose file is gone, saying so, and keeps the rest", async () => {
    fetching.mockImplementation(async (url, init) =>
      init?.method === "POST" ? accept() : new Response(null, { status: 404 }),
    );
    const onMissing = vi.fn();
    const copy = await copyPicturesTo(8, scene, { onMissing });
    expect(copy.elements.map((each) => each.id)).toEqual(["r"]);
    expect(onMissing).toHaveBeenCalledTimes(1);
  });

  it("does not take a picture for gone when the server cannot answer", async () => {
    fetching.mockImplementation(async () => new Response(null, { status: 500 }));
    await expect(copyPicturesTo(8, scene)).rejects.toThrow();
  });

  it("takes a picture still waiting to be stored with it", async () => {
    const elements = [image("a", "wb-9-3"), image("new", null), image("own", "wb-7-1")];
    const appState = { viewBackgroundColor: "#fff", gridSize: 20, gridModeEnabled: false };
    expect(toBoardScene(BOARD, elements, appState).elements.map((each) => each.id)).toEqual([
      "own",
    ]);
    const source = toBoardScene(BOARD, elements, appState, namesItsFile);
    const copy = await copyPicturesTo(8, source, { held });
    expect(copy.elements.map((each) => each.fileId)).toEqual(["wb-8-50", "wb-8-51"]);
  });
});

it("fromDataUrl reads the bytes and the type", async () => {
  const blob = fromDataUrl("data:image/png;base64,QUJD");
  expect(blob.type).toBe("image/png");
  expect(await blob.text()).toBe("ABC");
});
