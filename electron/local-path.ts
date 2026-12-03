import type { IpcMainInvokeEvent } from "electron";
import path from "path";
import { localPathProblem, type OpenLocalPathResult } from "../src/lib/rich-text/links";
import { createRefusalLog } from "../src/lib/refusal-log";
import { OPEN_LOCAL_PATH_CHANNEL } from "./ipc-channels";
import type { Logger } from "./log";
import { mainFrameFromApp } from "./sender-gate";

export type { OpenLocalPathResult };

interface LocalPathIpcDeps {
  handle(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<OpenLocalPathResult>,
  ): void;
  serverUrl(): string | undefined;
  isDirectory(folder: string): boolean | Promise<boolean>;
  /** The folder with every link and mapped drive resolved (fs.promises.realpath.native). */
  realPath?(folder: string): Promise<string>;
  /** shell.openPath: resolves to "" on success, an error message otherwise. */
  openPath(folder: string): Promise<string>;
  now?(): number;
  log?: Pick<Logger, "warn">;
}

type OpenLocalFolderDeps = Pick<LocalPathIpcDeps, "isDirectory" | "realPath" | "openPath"> & {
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
 * and isDirectory follows it. The resolved path is what gets checked and opened;
 * anything that still starts with two backslashes is a share, not a local folder.
 */
async function resolveFolder(
  folder: string,
  realPath: (folder: string) => Promise<string>,
): Promise<string | null> {
  const resolved = await settlesWithin(
    Promise.resolve()
      .then(() => realPath(folder))
      .catch(() => ""),
    FOLDER_CHECK_MS,
    "",
  );
  if (resolved === "") return null;
  const local = resolved.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, "");
  return local.startsWith("\\\\") ? null : path.win32.normalize(local);
}

/**
 * Opens a folder link from a note (ADR-0075). The renderer's checks are only
 * advice: the path is checked again here, and only an existing folder opens.
 */
export async function openLocalFolder(
  input: unknown,
  deps: OpenLocalFolderDeps,
): Promise<OpenLocalPathResult> {
  const first = typeof input === "string" ? localPathProblem(input) : "invalid";
  if (first !== null || typeof input !== "string") {
    deps.refuse?.(first ?? "invalid");
    return { ok: false, reason: "refused" };
  }
  const folder = path.win32.normalize(input.trim());
  const second = localPathProblem(folder);
  if (second !== null) {
    deps.refuse?.(second);
    return { ok: false, reason: "refused" };
  }
  const isFolder = await settlesWithin(
    Promise.resolve()
      .then(() => deps.isDirectory(folder))
      .catch(() => false),
    FOLDER_CHECK_MS,
    false,
  );
  if (!isFolder) return { ok: false, reason: "notFound" };
  const target = deps.realPath ? await resolveFolder(folder, deps.realPath) : folder;
  const problem = target === null ? "unresolved" : localPathProblem(target);
  if (target === null || problem !== null) {
    deps.refuse?.(problem ?? "unresolved");
    return { ok: false, reason: "refused" };
  }
  // Without the trailing separator Windows can run "name.exe" or "name.bat"
  // that sits beside the folder "name".
  const opened = await deps.openPath(path.win32.join(target, path.win32.sep)).then(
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
    return openLocalFolder(args[0], { ...deps, refuse });
  });
}
