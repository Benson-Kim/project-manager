"use client";

import "./excalidraw-asset-path";
import {
  CaptureUpdateAction,
  Excalidraw,
  exportToSvg,
  getCommonBounds,
  getVisibleSceneBounds,
  MainMenu,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { whiteboard as M } from "@/lib/messages/diagrams";
import { forEditor, mergeScenes, withLocalOnly } from "../model/merge";
import { isStorable, namesItsFile } from "../model/pictures";
import type { BoardScene } from "../model/scene";
import {
  keepPastedWords,
  mayTakeFocus,
  editorProblem,
  refuseFileDrop,
  returnFocus,
} from "./board-input";
import { BoardPictures, type PictureEditor } from "./board-pictures";
import {
  SceneChangeGate,
  editorTheme,
  toBoardScene,
  toEditorData,
  type EditorAppState,
  type SceneElement,
} from "./excalidraw-scene";
import { SidewaysScrollbar, type SidewaysSource } from "./sideways-scrollbar";

const SCENE_CHANGE_MS = 300;

/** What the toolbar asks of the board once it has loaded. */
export type BoardControls = {
  /** Gives the board the keyboard back after a tool was clicked. */
  focus: () => void;
  scrollToContent: () => void;
  /** Passes on the change still waiting to be reported; the board as drawn, or null if none was. */
  flush: () => BoardScene | null;
  /**
   * Puts a drawing saved on another screen into this one, in place: the view, the zoom and what is
   * being drawn here stay. `base` is the last drawing both had. Answers the two together.
   */
  merge: (base: BoardScene, saved: BoardScene) => BoardScene;
  /** The drawing to copy, once no picture is being sent: those still to be stored are in it. */
  stored: () => Promise<BoardScene>;
  /** The bytes the screen has for a picture. */
  heldPicture: (fileId: string) => Blob | null;
  /** The whole drawing as SVG markup, on a white background, for printing. */
  toSvg: () => Promise<string>;
};

type Props = {
  whiteboardId: number;
  /** What a saved file of the board is called. */
  name: string;
  initialScene: BoardScene;
  readOnly: boolean;
  onChange: (scene: BoardScene) => void;
  onReady?: (controls: BoardControls) => void;
  onPicturesUnsaved: (unsaved: boolean) => void;
  onPicturesAdding: (adding: boolean) => void;
  onProblem: (message: string) => void;
};

type Pending = { elements: readonly SceneElement[]; appState: EditorAppState };

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

/** What is being drawn, resized or typed in at this moment. */
function busyIn(appState: ReturnType<ExcalidrawImperativeAPI["getAppState"]>): Set<string> {
  const { newElement, resizingElement, multiElement, editingTextElement } = appState;
  return new Set(
    [newElement, resizingElement, multiElement, editingTextElement].flatMap((each) =>
      each ? [each.id] : [],
    ),
  );
}

function mergeInto(
  api: ExcalidrawImperativeAPI,
  whiteboardId: number,
  base: BoardScene,
  saved: BoardScene,
): BoardScene {
  const appState = api.getAppState();
  const current = api.getSceneElementsIncludingDeleted();
  const local = toBoardScene(whiteboardId, current, appState);
  const merged = mergeScenes(base, local, saved, busyIn(appState));
  const kept = new Set(merged.elements.map((element) => String(element.id)));
  // What was deleted here stays in the editor's list, for Undo, and so does a picture still being
  // stored, which it goes on filling in.
  const elements = withLocalOnly<Record<string, unknown>>(
    forEditor<Record<string, unknown>>(merged.elements, current),
    current.filter(
      (element) =>
        !kept.has(element.id) && (element.isDeleted || !isStorable(whiteboardId, element)),
    ),
  ) as unknown as typeof current;
  const { viewBackgroundColor, gridSize } = merged.appState;
  api.updateScene({
    elements,
    appState: {
      viewBackgroundColor,
      gridModeEnabled: gridSize != null,
      gridSize: gridSize ?? appState.gridSize,
    },
    // Undo on this screen takes back only what was done on it.
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  return merged;
}

function picturesFrom(
  api: ExcalidrawImperativeAPI,
  whiteboardId: number,
  page: Pick<PictureEditor, "report" | "unsaved" | "adding">,
  onProblem: (message: string) => void,
): BoardPictures {
  return new BoardPictures(
    whiteboardId,
    {
      ...page,
      elements: () => api.getSceneElementsIncludingDeleted(),
      files: () => api.getFiles(),
      addFile: (file) => api.addFiles([file]),
      aspect: async (dataUrl) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        return image.naturalWidth / image.naturalHeight;
      },
      replace: (elements) =>
        api.updateScene({
          elements: elements as unknown as ReturnType<typeof api.getSceneElements>,
          captureUpdate: CaptureUpdateAction.NEVER,
        }),
      capture: (elementId) => {
        if (api.getAppState().pendingImageElementId === elementId) return;
        const elements = api.getSceneElementsIncludingDeleted();
        if (!elements.some((each) => each.id === elementId && !each.isDeleted)) return;
        // updateScene drops elements already in the scene that have never been snapshotted, so
        // stepping the element out without capturing lets the second call record its history step.
        api.updateScene({
          elements: elements.filter((each) => each.id !== elementId),
        });
        api.updateScene({
          elements,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      },
    },
    () => !api.getAppState().viewModeEnabled,
    onProblem,
  );
}

function sidewaysFrom(api: ExcalidrawImperativeAPI): SidewaysSource {
  return {
    read: () => {
      const elements = api.getSceneElements();
      const [left, , right] = getVisibleSceneBounds(api.getAppState());
      if (elements.length === 0) return { content: null, view: { start: left, end: right } };
      const [x1, , x2] = getCommonBounds(elements);
      return { content: { start: x1, end: x2 }, view: { start: left, end: right } };
    },
    moveTo: (viewStart) => api.updateScene({ appState: { scrollX: -viewStart } }),
    subscribe: (onChange) => api.onChange(() => onChange()),
  };
}

const readTheme = () => document.documentElement.getAttribute("data-theme");
const serverTheme = () => null;

export default function WhiteboardCanvas({
  whiteboardId,
  name,
  initialScene,
  readOnly,
  onChange,
  onReady,
  onPicturesUnsaved,
  onPicturesAdding,
  onProblem,
}: Props) {
  const theme = editorTheme(useSyncExternalStore(subscribeTheme, readTheme, serverTheme));
  const [initialData] = useState(() => toEditorData(initialScene) as ExcalidrawInitialDataState);
  const [gate] = useState(() => new SceneChangeGate(whiteboardId, initialScene));
  const pictures = useRef<BoardPictures | null>(null);
  const editor = useRef<ExcalidrawImperativeAPI | null>(null);
  const latestOnSceneChange = useRef(onChange);
  const pending = useRef<Pending | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [sideways, setSideways] = useState<SidewaysSource | null>(null);
  const boardId = useId();
  const [autoFocus] = useState(() => mayTakeFocus(readOnly, document));

  useEffect(() => {
    latestOnSceneChange.current = onChange;
  });

  const flush = useCallback((): BoardScene | null => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const next = pending.current;
    pending.current = null;
    if (!next) return null;
    const scene = gate.take(next.elements, next.appState);
    if (scene) latestOnSceneChange.current(scene);
    return scene ?? null;
  }, [gate]);

  useEffect(() => () => void flush(), [flush]);

  useEffect(() => {
    pictures.current?.open();
    return () => pictures.current?.close();
  }, []);

  useEffect(() => {
    pictures.current?.sync();
  }, [readOnly]);

  // The editor reads its name prop only when it opens, and names its exports after it.
  useEffect(() => {
    editor.current?.updateScene({ appState: { name } });
  }, [name]);

  // The editor's own error box can be closed only by a click outside it.
  const toldProblem = useRef<string | null>(null);
  const handleChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>(
    (elements, appState) => {
      const problem = editorProblem(appState.errorMessage);
      const alreadyTold = problem === toldProblem.current;
      toldProblem.current = problem;
      if (problem && !alreadyTold) {
        editor.current?.updateScene({ appState: { errorMessage: null } });
        onProblem(problem);
      }
      if (!gate.noticed(elements, appState)) return;
      pictures.current?.sync();
      pending.current = { elements, appState };
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SCENE_CHANGE_MS);
    },
    [gate, flush, onProblem],
  );

  const handleApi = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      editor.current = api;
      setSideways(sidewaysFrom(api));
      const report = () => {
        pending.current = {
          elements: api.getSceneElementsIncludingDeleted(),
          appState: api.getAppState(),
        };
        flush();
      };
      const held = picturesFrom(
        api,
        whiteboardId,
        { report, unsaved: onPicturesUnsaved, adding: onPicturesAdding },
        onProblem,
      );
      pictures.current = held;
      held.sync();
      onReady?.({
        focus: () => returnFocus(document.getElementById(boardId), document.activeElement),
        flush,
        merge: (base, saved) => {
          clearTimeout(timer.current);
          pending.current = null;
          const merged = mergeInto(api, whiteboardId, base, saved);
          gate.hold(merged);
          held.sync();
          return merged;
        },
        scrollToContent: () =>
          api.scrollToContent(undefined, { fitToContent: true, animate: true }),
        stored: async () => {
          await held.settled();
          flush();
          return toBoardScene(
            whiteboardId,
            api.getSceneElementsIncludingDeleted(),
            api.getAppState(),
            namesItsFile,
          );
        },
        heldPicture: (fileId) => held.held(fileId),
        toSvg: async () => {
          held.sync();
          await held.settled();
          const svg = await exportToSvg({
            elements: api.getSceneElements(),
            appState: { ...api.getAppState(), exportBackground: true, exportWithDarkMode: false },
            files: api.getFiles(),
            exportPadding: 16,
          });
          return new XMLSerializer().serializeToString(svg);
        },
      });
    },
    [onReady, onPicturesUnsaved, onPicturesAdding, onProblem, whiteboardId, boardId, flush, gate],
  );

  const pasteWords = useCallback((event: React.ClipboardEvent) => {
    keepPastedWords(event.nativeEvent.clipboardData!, window.location.origin, () =>
      // After the editor has put the words on the board.
      setTimeout(() =>
        editor.current?.updateScene({ appState: { errorMessage: M.picturePasteFailed } }),
      ),
    );
  }, []);

  const keepPicture = useCallback((picture: File) => pictures.current!.keep(picture), []);

  return (
    <div
      data-testid="whiteboard-canvas"
      className="flex h-full w-full flex-col [&_.default-sidebar]:hidden [&_.default-sidebar-trigger]:hidden"
    >
      <div
        id={boardId}
        className="min-h-0 flex-1"
        onDropCapture={readOnly ? refuseFileDrop : undefined}
        onPasteCapture={readOnly ? undefined : pasteWords}
      >
        <Excalidraw
          excalidrawAPI={handleApi}
          name={name}
          initialData={initialData}
          onChange={handleChange}
          viewModeEnabled={readOnly}
          autoFocus={autoFocus}
          theme={theme}
          generateIdForFile={keepPicture}
          validateEmbeddable={false}
        >
          <MainMenu>
            <MainMenu.DefaultItems.LoadScene />
            <MainMenu.DefaultItems.SaveToActiveFile />
            <MainMenu.DefaultItems.Export />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.Help />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
        </Excalidraw>
      </div>
      {sideways && <SidewaysScrollbar source={sideways} controls={boardId} />}
    </div>
  );
}
