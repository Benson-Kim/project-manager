import type { IpcMainInvokeEvent } from "electron";
import path from "path";
import { localPathProblem, type OpenLocalPathResult } from "../src/lib/rich-text/links";
import { createRefusalLog } from "../src/lib/refusal-log";
import { OPEN_LOCAL_PATH_CHANNEL, PICK_LOCAL_PATH_CHANNEL } from "./ipc-channels";
import type { Logger } from "./log";
import { mainFrameFromApp } from "./sender-gate";

export type { OpenLocalPathResult };

/** A link points at a folder to show in Explorer, or a file to open in its own app. */
export type LocalTargetKind = "folder" | "file";

interface LocalPathIpcDeps {
  handle(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<OpenLocalPathResult>,
  ): void;
  serverUrl(): string | undefined;
  /** What is at this path, or null when nothing is. */
  kindOf(target: string): LocalTargetKind | null | Promise<LocalTargetKind | null>;
  /** The target with every link and mapped drive resolved (fs.promises.realpath.native). */
  realPath?(target: string): Promise<string>;
  /** shell.openPath: resolves to "" on success, an error message otherwise. */
  openPath(target: string): Promise<string>;
  now?(): number;
  log?: Pick<Logger, "warn">;
}

type OpenLocalTargetDeps = Pick<LocalPathIpcDeps, "kindOf" | "realPath" | "openPath"> & {
  refuse?(reason: string): void;
};

const OPEN_BURST = 3;
const OPEN_WINDOW_MS = 5_000;
const FOLDER_CHECK_MS = 2_000;

function settlesWithin<T>(check: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const giveUp = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([check, giveUp]).finally(() => clearTimeout(timer));
}

/**
 * A mapped drive or a link can point a local-looking path at a network share,
 * and the stat follows it. The resolved path is what gets checked and opened;
 * anything that still starts with two backslashes is a share, not a local path.
 */
async function resolveTarget(
  target: string,
  realPath: (target: string) => Promise<string>,
): Promise<string | null> {
  const resolved = await settlesWithin(
    Promise.resolve()
      .then(() => realPath(target))
      .catch(() => ""),
    FOLDER_CHECK_MS,
    "",
  );
  if (resolved === "") return null;
  const local = resolved.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, "");
  return local.startsWith("\\\\") ? null : path.win32.normalize(local);
}

/**
 * Opens a link to this PC from a note (ADR-0075): a folder in Explorer, a file in
 * whatever opens it. The renderer's checks are only advice: the path is checked
 * again here, and again once resolved, and only something that exists opens.
 */
export async function openLocalTarget(
  input: unknown,
  deps: OpenLocalTargetDeps,
): Promise<OpenLocalPathResult> {
  const first = typeof input === "string" ? localPathProblem(input) : "invalid";
  if (first !== null || typeof input !== "string") {
    deps.refuse?.(first ?? "invalid");
    return { ok: false, reason: "refused" };
  }
  const asked = path.win32.normalize(input.trim());
  const second = localPathProblem(asked);
  if (second !== null) {
    deps.refuse?.(second);
    return { ok: false, reason: "refused" };
  }
  const kind = await settlesWithin(
    Promise.resolve()
      .then(() => deps.kindOf(asked))
      .catch(() => null),
    FOLDER_CHECK_MS,
    null,
  );
  if (kind === null) return { ok: false, reason: "notFound" };
  const target = deps.realPath ? await resolveTarget(asked, deps.realPath) : asked;
  const problem = target === null ? "unresolved" : localPathProblem(target);
  if (target === null || problem !== null) {
    deps.refuse?.(problem ?? "unresolved");
    return { ok: false, reason: "refused" };
  }
  // Without the trailing separator Windows can run "name.exe" or "name.bat"
  // that sits beside the folder "name". A file is opened as it stands, and the
  // extension check above has already refused every program and script.
  const opening = kind === "folder" ? path.win32.join(target, path.win32.sep) : target;
  const opened = await deps.openPath(opening).then(
    (failure) => !failure,
    () => false,
  );
  if (opened) return { ok: true };
  deps.refuse?.("open-failed");
  return { ok: false, reason: "refused" };
}

export function registerLocalPathIpc(deps: LocalPathIpcDeps): void {
  const now = deps.now ?? Date.now;
  const logRefusal = createRefusalLog((line) => deps.log?.warn(line), now);
  const refuse = (reason: string) => logRefusal("folder", reason);
  let recent: number[] = [];
  deps.handle(OPEN_LOCAL_PATH_CHANNEL, async (event, ...args) => {
    const fromApp = mainFrameFromApp(event, deps.serverUrl());
    if (!fromApp || args.length !== 1) {
      refuse(fromApp ? "arguments" : "sender");
      throw new Error("Folder links open only from the app's own pages.");
    }
    const at = now();
    recent = recent.filter((time) => at - time < OPEN_WINDOW_MS);
    if (recent.length >= OPEN_BURST) {
      refuse("rate-limit");
      return { ok: false, reason: "refused" };
    }
    recent.push(at);
    return openLocalTarget(args[0], { ...deps, refuse });
  });
}

/** What the Choose folder / Choose file buttons get back (ADR-0075). */
export type PickLocalPathResult =
  { ok: true; path: string } | { ok: false; reason: "cancelled" | "refused" };

interface PickLocalPathIpcDeps {
  handle(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<PickLocalPathResult>,
  ): void;
  serverUrl(): string | undefined;
  /** The Windows picker: the chosen path, or null when it was closed without one. */
  choose(kind: LocalTargetKind): Promise<string | null>;
  log?: Pick<Logger, "warn">;
}

type ChooseDeps = Pick<PickLocalPathIpcDeps, "choose"> & { refuse?(reason: string): void };

/**
 * Picking a folder or a file to link instead of pasting its path. The person chooses in
 * Windows' own picker, so nothing a page says decides what is offered; what comes back is
 * held to the same rule as a pasted path, and a program or script is refused here as well.
 */
export async function chooseLocalTarget(
  kind: unknown,
  deps: ChooseDeps,
): Promise<PickLocalPathResult> {
  if (kind !== "folder" && kind !== "file") {
    deps.refuse?.("arguments");
    return { ok: false, reason: "refused" };
  }
  const picked = await Promise.resolve()
    .then(() => deps.choose(kind))
    .catch(() => null);
  if (typeof picked !== "string" || picked.trim() === "") return { ok: false, reason: "cancelled" };
  // A folder picker can hand back "C:\Projects\"; the link shows the path, so it ends at its name.
  const chosen = path.win32.normalize(picked.trim());
  const target = chosen.length > 3 ? chosen.replace(/[\\/]+$/, "") : chosen;
  const problem = localPathProblem(target);
  if (problem !== null) {
    deps.refuse?.(problem);
    return { ok: false, reason: "refused" };
  }
  return { ok: true, path: target };
}

export function registerPickLocalPathIpc(deps: PickLocalPathIpcDeps): void {
  const logRefusal = createRefusalLog((line) => deps.log?.warn(line));
  const refuse = (reason: string) => logRefusal("picker", reason);
  // The picker is modal to the app, so a second request while one is open is never a person.
  let open = false;
  deps.handle(PICK_LOCAL_PATH_CHANNEL, async (event, ...args) => {
    const fromApp = mainFrameFromApp(event, deps.serverUrl());
    if (!fromApp || args.length !== 1) {
      refuse(fromApp ? "arguments" : "sender");
      throw new Error("Folder links are chosen only from the app's own pages.");
    }
    if (open) {
      refuse("already-open");
      return { ok: false, reason: "refused" };
    }
    open = true;
    try {
      return await chooseLocalTarget(args[0], { ...deps, refuse });
    } finally {
      open = false;
    }
  });
}
