import { execFile } from "child_process";
import path from "path";
import { promisify } from "util";
import { messages } from "../src/lib/messages";
import { windowsPowershellPath } from "../src/lib/windows-sql-core";
import { windowsProgramData, windowsSystemRoot } from "./app-folders";
import type { StageElevated } from "./backup";
import { SETUP_FILE_UNVERIFIED, STAGE_RESTORE_FILE, isAppDataRoot } from "./elevated-setup";
import type { Logger } from "./log";
import { ElevationDeclinedError, runElevatedSetupScript } from "./sql-service";
import { currentAccountUserSid } from "./user-sid";

const execFileAsync = promisify(execFile);
const copy = messages.desktopBackup;

// Far above any real path, and well inside what a Windows command line holds once encoded.
const MAX_SOURCE_LENGTH = 1_000;

// setup/stage-restore.ps1 exits with these. 1 is any other failure of the elevated run, also after
// an approval, so it gets the general message.
const REFUSALS: Readonly<Record<number, string>> = {
  10: copy.restoreNeedsAdmin,
  [SETUP_FILE_UNVERIFIED]: copy.restoreSetupChanged,
  31: copy.restoreFromNetwork,
  32: copy.restoreLinked,
  33: copy.restoreFileChanged,
  34: copy.restoreFolderMissing,
  35: copy.restoreNotABackup,
};

/** The data folder's name, only when `backupDir` is the app's own Backups folder. */
function dataFolderOf(backupDir: string, beta: boolean): string {
  const root = path.win32.dirname(path.win32.normalize(backupDir));
  const own =
    path.win32.basename(backupDir).toLowerCase() === "backups" &&
    isAppDataRoot(root, windowsProgramData(), beta);
  if (!own) throw new Error(copy.restoreCopyFailed);
  return path.win32.basename(root);
}

async function deleteStaged(file: string): Promise<void> {
  // DeleteFile needs only the right the copy was given; fs.unlink also asks to write attributes.
  await execFileAsync(
    windowsPowershellPath(windowsSystemRoot()),
    ["-NoProfile", "-NonInteractive", "-Command", "[IO.File]::Delete($env:MODULUS_STAGED_FILE)"],
    {
      env: {
        SystemRoot: windowsSystemRoot(),
        WINDIR: windowsSystemRoot(),
        MODULUS_STAGED_FILE: file,
      },
      windowsHide: true,
      timeout: 30_000,
    },
  );
}

/** Copies the picked backup into Staging with one administrator approval. */
export function elevatedStaging(opts: {
  scriptPath: string;
  beta: boolean;
  packaged: boolean;
  log: Logger;
}): StageElevated {
  const { log } = opts;
  return async ({ source, sha256, backupDir, name }) => {
    if (source.length > MAX_SOURCE_LENGTH) throw new Error(copy.restoreCopyFailed);
    const sid = await currentAccountUserSid();
    const args = [
      ...["-DataFolder", dataFolderOf(backupDir, opts.beta)],
      ...["-Name", name, "-Sha256", sha256],
      ...["-SourceBase64", Buffer.from(source, "utf8").toString("base64")],
      ...(sid ? ["-RequesterSid", sid] : []),
    ];
    log.info("[restore] requesting elevation to stage the backup");
    let code: number;
    try {
      code = await runElevatedSetupScript(STAGE_RESTORE_FILE, opts.scriptPath, args, opts.packaged);
    } catch (err) {
      if (err instanceof ElevationDeclinedError) {
        log.warn("[restore] administrator approval was not given");
        throw new Error(copy.restoreNeedsAdmin);
      }
      // A failed or timed-out process error carries its whole encoded command line.
      if (!(err as { cmd?: string }).cmd) throw err;
      log.error("[restore] the elevated copy did not finish");
      throw new Error(copy.restoreCopyFailed);
    }
    if (code !== 0) {
      log.error(`[restore] the backup was not staged (code ${code})`);
      throw new Error(REFUSALS[code] ?? copy.restoreCopyFailed);
    }
    const file = path.join(backupDir, "Staging", name);
    return () => deleteStaged(file);
  };
}
