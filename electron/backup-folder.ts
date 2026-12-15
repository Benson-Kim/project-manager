import fs from "fs";
import { messages } from "../src/lib/messages";
import { hasAnySymlinkAncestorFs, hasRemoteReparseTargetFs } from "./local-path-win";

const copy = messages.desktopBackup;

/** `\\server\share`: Windows sends the user's sign-in to whatever machine the path names. */
export function isNetworkPath(target: string): boolean {
  return /^[\\/]{2}/.test(target.trim());
}

/** What to do about a copy folder that cannot be used. */
export function copyFolderAdvice(dir: string): string {
  return isNetworkPath(dir) ? copy.useDriveLetter : copy.chooseOutside;
}

export interface OpenFolderDeps {
  hasRemoteTarget(dir: string): Promise<boolean>;
  hasLink(dir: string): boolean;
  isFolder(dir: string): boolean;
  /** shell.openPath: resolves to "" on success, an error message otherwise. */
  open(dir: string): Promise<string>;
}

export const openFolderChecks: Omit<OpenFolderDeps, "open"> = {
  hasRemoteTarget: (dir) => hasRemoteReparseTargetFs(dir),
  hasLink: hasAnySymlinkAncestorFs,
  isFolder: (dir) => {
    try {
      return fs.lstatSync(dir).isDirectory();
    } catch {
      return false;
    }
  },
};

/** Opens the copy folder; resolves to what to tell the user when it was not opened. */
export async function openBackupFolder(
  dir: string,
  copying: boolean,
  deps: OpenFolderDeps,
): Promise<string | null> {
  if (/^[A-Za-z]:[\\/]/.test(dir) && ((await deps.hasRemoteTarget(dir)) || deps.hasLink(dir))) {
    return copy.openYourself;
  }
  if (!deps.isFolder(dir)) return copying ? copy.notFound : copy.notCopying;
  return (await deps.open(dir)) === "" ? null : copy.openYourself;
}
