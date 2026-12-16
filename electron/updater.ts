import { app, BrowserWindow, dialog, Notification, type MessageBoxOptions } from "electron";
import type { UpdateInfo } from "electron-updater";
import fs from "fs";
import path from "path";
import { readBakedUpdateConfig, type BakedUpdateConfig } from "./integrity";
import { updateNotIncludedText } from "./licence/licence-text";
import type { Licence } from "./licence/policy";
import type { Logger } from "./log";
import { paths } from "./paths";
import { alignDifferentialBase, updaterCacheDir, type BaseState } from "./update-cache";
import { isSignatureRefusal } from "./update-publishers";
import { verifyInstallerIntegrity } from "./update-verify";
import {
  checkAnswer,
  installOutcome,
  isMandatory,
  isNewer,
  releaseIncluded,
  releaseNotesText,
  type CheckAnswer,
} from "./update-policy";
import type { SettingsStore } from "./user-settings";

const FIRST_CHECK_MS = 30_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60_000;
/** Reminder for an update that is ready but not installed yet. */
const REMIND_AFTER_MS = 24 * 60 * 60_000;
/** Time a required update gives people to save what they are typing. */
const REQUIRED_GRACE_MS = 5 * 60_000;
/**
 * Still running this long after "Restart and update": the installer did not start. It reads
 * its whole 400 MB file before it closes the app, so this leaves room for a slow disk.
 */
const INSTALL_START_MS = 60_000;
/**
 * Windows keeps a notice in the Action Center after the app that showed it has quit, and a
 * click on it then reaches nobody. One fixed id makes each new notice replace the last.
 */
const NOTICE_ID = "update-ready";

export interface UpdaterHooks {
  getWindow(): BrowserWindow | null;
  /** Brings the main window to the front, so the update dialog opens on top of it. */
  showWindow(): void;
  /** Marks the app as quitting and waits for any backup/restore to finish. */
  prepareToQuit(): Promise<void>;
  /** The installer did not start: the app keeps running. */
  cancelQuit(): void;
  /** Shows or clears the tray's "Install update" item. */
  onReadyChanged(version: string | null): void;
  /** A short notice that needs no answer. */
  notify(title: string, body: string): void;
  /** This PC's licence; null when licensing is off or there is none. */
  licence(): Pick<Licence, "kind" | "updatesUntil"> | null;
}

export interface Updater {
  /** Tray → "Check for updates": checks now and tells the user the result. */
  checkNow(): Promise<void>;
  /** Tray → "Install update …". */
  installNow(): Promise<void>;
}

/**
 * Updates from the feed baked in at build time (electron-builder writes
 * resources/app-update.yml; CI points it at this repo's GitHub Releases).
 *
 * - New versions download quietly in the background (only the changed blocks,
 *   see update-cache.ts), once the licence is known to include them.
 * - Optional update: a Windows notification and a tray item. Nothing installs
 *   until someone clicks "Restart and update"; quitting does NOT install it.
 * - Required update (release marked with minimumVersion): a warning, then the
 *   app restarts to install after REQUIRED_GRACE_MS.
 * - Always the newest: the feed is asked again before a downloaded update is
 *   offered or installed, and a newer release replaces it (see checkAnswer).
 * - The next start says whether the update installed.
 *
 * Installing runs the NSIS installer silently. The app is installed per user,
 * so no administrator approval is needed (build-resources/installer.nsh). The
 * app reopens afterwards and upgrades the database on start (backup first).
 */
export function resolveInstallerSha512(
  info: Pick<UpdateInfo, "files"> & { sha512?: string },
): string | undefined {
  const exe = Array.isArray(info.files)
    ? info.files.find((f) => typeof f.url === "string" && f.url.toLowerCase().endsWith(".exe"))
    : undefined;
  return typeof exe?.sha512 === "string"
    ? exe.sha512
    : typeof info.sha512 === "string"
      ? info.sha512
      : undefined;
}

export function setupAutoUpdater(
  log: Logger,
  settings: Pick<SettingsStore, "get" | "set">,
  hooks: UpdaterHooks,
  deps?: { autoUpdater?: typeof import("electron-updater").autoUpdater },
): Updater | null {
  if (!app.isPackaged) {
    log.info("[updater] no update feed configured — auto-update disabled");
    return null;
  }
  let baked: BakedUpdateConfig | null;
  try {
    baked = readBakedUpdateConfig({ isPackaged: true });
  } catch (err) {
    log.error("[updater] baked update configuration unreadable — auto-update disabled", err);
    return null;
  }
  if (!baked || baked.disabled || !baked.feed) {
    log.info("[updater] no update feed configured — auto-update disabled");
    return null;
  }
  const publishers = baked.publisherNames;
  const unverified = baked.unverified;
  if (publishers.length === 0 && !unverified) {
    log.error(
      "[updater] no baked publisher subject configured — refusing auto-updates (fail closed)",
    );
    return null;
  }

  // Loaded lazily so a build without a feed never touches it.
  const autoUpdater =
    deps?.autoUpdater ??
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("electron-updater") as typeof import("electron-updater")).autoUpdater;
  autoUpdater.logger = {
    info: log.info,
    warn: log.warn,
    error: (m: unknown) => log.error(String(m)),
    debug: () => {},
  };
  autoUpdater.autoDownload = false; // "update-available" downloads what the licence includes
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.disableWebInstaller = true; // we ship the full NSIS installer
  autoUpdater.setFeedURL({
    ...baked.feed,
    ...(unverified ? {} : { publisherName: publishers }),
  } as Parameters<typeof autoUpdater.setFeedURL>[0]);
  log.info(
    unverified
      ? "[updater] this build is unsigned: each installer is checked against the digest published with its release"
      : `[updater] installer signatures are verified against ${publishers.join(" | ")}`,
  );

  const feedFile = process.resourcesPath ? path.join(process.resourcesPath, "app-update.yml") : "";
  const diskFeed = feedFile && fs.existsSync(feedFile) ? fs.readFileSync(feedFile, "utf8") : "";
  const cacheDir = updaterCacheDir(diskFeed);

  let ready: UpdateInfo | null = null;
  let readyDownloadedFile: string | null = null;
  let readyRequired = false;
  let expectedDownloadVersion = "";
  let expectedDownloadSha512: string | undefined;
  let inFlightCheck: ReturnType<typeof autoUpdater.checkForUpdates> | null = null;
  let requiredTimer: NodeJS.Timeout | null = null;
  let installTimer: NodeJS.Timeout | null = null;
  let lastNotice = { version: "", at: 0 };
  let available = "";
  let refused = "";
  let excluded = "";
  let installing = false;
  let offering = false;
  let base: BaseState | null = null;
  // Held while it can still be clicked: a garbage-collected Notification drops its click.
  let notice: Notification | null = null;

  const verifyDownloaded = (
    filePath: string,
    expectedVersion: string,
    expectedSha512?: string,
  ): Promise<string | null> =>
    verifyInstallerIntegrity({
      filePath,
      expectedVersion,
      currentVersion: app.getVersion(),
      publisherNames: publishers,
      expectedSha512,
      allowUnsigned: unverified,
    });

  // Fail closed: override both verifyUpdateCodeSignature and NsisUpdater.verifySignature so
  // mutable app-update.yml on disk can never weaken publisher enforcement or downgrade checks.
  const updaterWithHooks = autoUpdater as unknown as {
    verifyUpdateCodeSignature: (
      ignoredPublishers: string[],
      tempUpdateFile: string,
    ) => Promise<string | null>;
    verifySignature: (tempUpdateFile: string) => Promise<string | null>;
  };
  updaterWithHooks.verifyUpdateCodeSignature = async (_ignoredPublishers, tempUpdateFile) =>
    verifyDownloaded(
      tempUpdateFile,
      expectedDownloadVersion || ready?.version || "",
      expectedDownloadSha512,
    );
  updaterWithHooks.verifySignature = (tempUpdateFile) =>
    verifyDownloaded(
      tempUpdateFile,
      expectedDownloadVersion || ready?.version || "",
      expectedDownloadSha512,
    );

  const ask = async (opts: MessageBoxOptions): Promise<number> => {
    const win = hooks.getWindow();
    const r = win?.isVisible()
      ? await dialog.showMessageBox(win, opts)
      : await dialog.showMessageBox(opts);
    return r.response;
  };

  const whatsNew = (info: UpdateInfo) => {
    const notes = releaseNotesText(info.releaseNotes);
    return notes ? `What's new:\n${notes}\n\n` : "";
  };

  const reportLastInstall = (): void => {
    const attempted = settings.get().updateInstalling;
    if (attempted === undefined) return;
    settings.set({ updateInstalling: undefined });
    const outcome = installOutcome(app.getVersion(), attempted);
    if (outcome === "updated") {
      log.info(`[updater] updated to ${app.getVersion()}`);
      hooks.notify("Update installed", `You now have version ${app.getVersion()}.`);
    } else if (outcome === "not-installed") {
      log.error(`[updater] ${attempted} did not install; ${app.getVersion()} is still running`);
      hooks.notify(
        "Update not installed",
        `Version ${attempted} could not be installed. It will be offered again.`,
      );
    }
  };

  const installFailed = (err: unknown): void => {
    if (!installing) return;
    installing = false;
    if (installTimer) clearTimeout(installTimer);
    installTimer = null;
    hooks.cancelQuit();
    log.error("[updater] the installer did not start", err);
    void ask({
      type: "warning",
      title: "Update not installed",
      message: "The update could not be installed.",
      detail: "Try again from the tray menu.",
      buttons: ["OK"],
      noLink: true,
    });
    settings.set({ updateInstalling: undefined });
  };

  // quitAndInstall reports a refusal (no downloaded installer) as an "error" event, not a throw.
  const startInstaller = (): void => {
    const seen: { error?: unknown } = {};
    const onError = (err: Error) => {
      seen.error = err;
    };
    autoUpdater.once("error", onError);
    try {
      autoUpdater.quitAndInstall(true, true); // silent, reopen afterwards
    } finally {
      autoUpdater.removeListener("error", onError);
    }
    if (seen.error !== undefined) throw seen.error;
  };

  const install = async (): Promise<void> => {
    if (installing || !ready) return;
    installing = true;
    readyRequired = false;
    if (requiredTimer) clearTimeout(requiredTimer);
    requiredTimer = null;
    const info = ready;
    const version = info.version;
    notice?.close();
    notice = null;
    log.info(`[updater] installing ${version}`);
    try {
      await hooks.prepareToQuit();
      const installerFile =
        readyDownloadedFile ??
        (autoUpdater as unknown as { downloadedUpdateHelper?: { file?: string | null } })
          .downloadedUpdateHelper?.file ??
        null;
      if (!installerFile) {
        dropReady();
        throw new Error("Downloaded update installer path is missing.");
      }
      const installError = await verifyDownloaded(
        installerFile,
        version,
        resolveInstallerSha512(info),
      );
      if (installError !== null) {
        dropReady();
        throw Object.assign(new Error(installError), { code: "ERR_UPDATER_INVALID_SIGNATURE" });
      }
      settings.set({ updateInstalling: version });
      startInstaller();
      installTimer = setTimeout(
        () => installFailed(new Error("The app did not close to let the installer run.")),
        INSTALL_START_MS,
      );
    } catch (err) {
      installFailed(err);
    }
  };

  const offer = async (): Promise<void> => {
    const info = ready;
    if (!info || offering || installing) return;
    offering = true;
    try {
      const response = await ask({
        type: "info",
        title: "Update ready",
        message: `Modulus ${info.version} is ready to install.`,
        detail: `${whatsNew(info)}Save your work first: the app restarts to update.`,
        buttons: ["Restart and update", "Later"],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (response === 0) await install();
    } finally {
      offering = false;
    }
  };

  const announce = (info: UpdateInfo): void => {
    const now = Date.now();
    if (lastNotice.version === info.version && now - lastNotice.at < REMIND_AFTER_MS) return;
    lastNotice = { version: info.version, at: now };
    if (!Notification.isSupported()) {
      void offer();
      return;
    }
    notice?.close();
    notice = new Notification({
      id: NOTICE_ID,
      title: `Update ${info.version} is ready`,
      body: "Click to install.",
      icon: paths.icon,
    });
    notice.on("click", () => {
      hooks.showWindow();
      void offerNewest();
    });
    notice.show();
  };

  const enforce = async (info: UpdateInfo): Promise<void> => {
    if (requiredTimer) return;
    const minutes = Math.round(REQUIRED_GRACE_MS / 60_000);
    log.warn(
      `[updater] ${info.version} is required (minimumVersion ${String((info as { minimumVersion?: unknown }).minimumVersion)}); installing in ${minutes} min`,
    );
    requiredTimer = setTimeout(() => void install(), REQUIRED_GRACE_MS);
    const response = await ask({
      type: "warning",
      title: "Required update",
      message: `Modulus ${info.version} is a required update.`,
      detail: `${whatsNew(info)}Save your work: the app restarts to update in ${minutes} minutes.`,
      buttons: ["Restart now", `Restart in ${minutes} minutes`],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) await install();
  };

  /**
   * A required release installs itself after a short warning, and what marks one comes from
   * the same feed as the installer. A build that cannot check a signature has no way to tell
   * that mark apart from one written by whoever reached the feed, so it would hand them an
   * install nobody agreed to. An unsigned build therefore only ever offers: someone clicks.
   */
  const isRequired = (info: UpdateInfo): boolean => {
    const required = isMandatory(
      app.getVersion(),
      info as UpdateInfo & { minimumVersion?: unknown },
    );
    if (required && unverified) {
      log.warn(
        `[updater] ${info.version} asks to install itself; on an unsigned build it is only offered`,
      );
      return false;
    }
    return required;
  };

  // A newer release replaces one downloaded earlier: nobody installs the version it replaced.
  const dropReady = (): void => {
    ready = null;
    readyDownloadedFile = null;
    readyRequired = false;
    hooks.onReadyChanged(null);
    notice?.close();
    notice = null;
    if (requiredTimer) clearTimeout(requiredTimer);
    requiredTimer = null;
    autoUpdater.autoInstallOnAppQuit = false;
  };

  const included = (info: UpdateInfo): boolean => {
    const licence = hooks.licence();
    if (releaseIncluded(licence, info.releaseDate)) return true;
    log.info(`[updater] ${info.version} is not included with this licence; not downloaded`);
    if (excluded !== info.version && licence?.updatesUntil != null) {
      excluded = info.version;
      hooks.notify(
        "Update not included",
        updateNotIncludedText(info.version, licence.updatesUntil),
      );
    }
    return false;
  };

  autoUpdater.on("update-available", (info: UpdateInfo) => {
    if (!included(info)) return;
    if (!isNewer(info.version, app.getVersion())) {
      log.warn(`[updater] ignoring non-newer update ${info.version} on ${app.getVersion()}`);
      return;
    }
    const kind = isRequired(info) ? "required" : "optional";
    available = info.version;
    expectedDownloadVersion = info.version;
    expectedDownloadSha512 = resolveInstallerSha512(info);
    log.info(`[updater] ${info.version} available (${kind}), downloading`);
    // Keep any already-downloaded verified update intact until the newer release finishes downloading.
    // A failed download is reported through the "error" event.
    autoUpdater.downloadUpdate().catch(() => undefined);
  });

  autoUpdater.on("update-downloaded", (info: UpdateInfo & { downloadedFile?: string }) => {
    if (ready && ready.version !== info.version) {
      if (requiredTimer) clearTimeout(requiredTimer);
      requiredTimer = null;
    }
    ready = info;
    readyDownloadedFile = info.downloadedFile ?? null;
    hooks.onReadyChanged(info.version);
    const required = isRequired(info);
    readyRequired = required;
    autoUpdater.autoInstallOnAppQuit = false;
    log.info(`[updater] ${info.version} ready to install (${required ? "required" : "optional"})`);
    if (required) void enforce(info);
    else announce(info);
  });

  // Offline, GitHub down, rate limit…: log only, never bother the user. A refused signature
  // is different: this PC will never install that release by itself (ADR-0034), so say so once.
  autoUpdater.on("error", (err) => {
    if (!isSignatureRefusal(err)) {
      log.warn(`[updater] ${err?.message ?? String(err)}`);
      return;
    }
    log.error(`[updater] installer refused, not from a trusted publisher: ${err.message}`);
    if (!available || refused === available) return;
    refused = available;
    hooks.notify(
      "Update not installed",
      `Modulus ${available} could not be verified, so it was not installed. Download the latest installer to keep updating.`,
    );
  });

  const alignBase = (): void => {
    if (!cacheDir) return;
    try {
      const state = alignDifferentialBase(cacheDir);
      if (state !== base) log.info(`[updater] differential download base: ${state} (${cacheDir})`);
      base = state;
    } catch (err) {
      log.warn(
        `[updater] differential download base not checked: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const checkForUpdates = () => {
    if (inFlightCheck) return inFlightCheck;
    alignBase();
    const pending = autoUpdater.checkForUpdates().finally(() => {
      if (inFlightCheck === pending) inFlightCheck = null;
    });
    inFlightCheck = pending;
    return pending;
  };

  const check = () =>
    checkForUpdates().catch((e) => {
      log.warn(`[updater] check failed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    });

  // Required quit installs go through install() so signature + digest verification never gets bypassed.
  app.on("before-quit", (e) => {
    if (!ready || !readyRequired || installing) return;
    e.preventDefault();
    void install();
  });

  // A notice left behind would outlive the app that can act on it.
  app.on("will-quit", () => notice?.close());

  reportLastInstall();
  setTimeout(() => void check(), FIRST_CHECK_MS);
  setInterval(() => void check(), CHECK_INTERVAL_MS);

  /** Asks the feed first, so an update downloaded earlier is never offered over a newer one. */
  const freshCheck = async (): Promise<{
    answer: CheckAnswer;
    latest: string | null;
    notIncluded: string | null;
  }> => {
    let result: Awaited<ReturnType<typeof autoUpdater.checkForUpdates>> = null;
    let failed = false;
    try {
      result = await checkForUpdates();
    } catch (err) {
      failed = true;
      log.warn(`[updater] check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const offered = result?.isUpdateAvailable ? result.updateInfo : null;
    const latest =
      offered && releaseIncluded(hooks.licence(), offered.releaseDate) ? offered.version : null;
    const notIncluded = offered && !latest ? offered.version : null;
    return { answer: checkAnswer(ready?.version ?? null, latest, failed), latest, notIncluded };
  };

  const tell = ({ answer, latest, notIncluded }: Awaited<ReturnType<typeof freshCheck>>) => {
    const updatesUntil = hooks.licence()?.updatesUntil;
    return ask({
      type: answer === "failed" ? "warning" : "info",
      title: "Updates",
      message:
        answer === "failed"
          ? "Could not check for updates. Check the internet connection."
          : answer === "downloading"
            ? `Modulus ${latest} is downloading.`
            : notIncluded && updatesUntil != null
              ? updateNotIncludedText(notIncluded, updatesUntil)
              : `You have the latest version (${app.getVersion()}).`,
      buttons: ["OK"],
    });
  };

  const offerNewest = async (): Promise<void> => {
    const checked = await freshCheck();
    if (checked.answer === "offer-ready") return offer();
    await tell(checked);
  };

  return {
    checkNow: offerNewest,
    async installNow() {
      const checked = await freshCheck();
      if (checked.answer === "offer-ready") return install();
      await tell(checked);
    },
  };
}
