import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  utilityProcess,
  type BrowserWindowConstructorOptions,
  type ContextMenuParams,
  type WebContents,
} from "electron";
import { LEAVE_QUESTION, letLeave } from "./leave-question";
import { CALENDAR_CLIENTS } from "./calendar-clients";
import { startCalendarFeed, type CalendarFeedServer } from "./calendar-feed";
import {
  calendarCallbackListener,
  type CalendarCallbackListener,
  calendarSignInReply,
  loadCalendarTokenKey,
  pickCalendarPort,
} from "./calendar-loopback";
import { finishCalendarSignIn, tellSignInStopped } from "./calendar-reply";
import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { ensureAdminAccount, resetAdminPassword, type Argon2Like } from "./admin-account";
import { showAdminCredentials } from "./admin-credentials";
import { recoverAdminPassword, registerAdminRecoveryIpc } from "./admin-recovery";
import {
  createBackoffTracker,
  recordDesktopRestoreAudit,
  verifyAdminCredentialsWithUser,
  type Argon2VerifyLike,
} from "./admin-verify";
import {
  backupDatabase,
  latestBackup,
  restoreDatabase,
  stageBackup,
  withStagedBackup,
  isRemoteBackup,
  finishInterruptedRestore,
  canServeAfterFailedRestore,
  UnfinishedRestoreError,
  type BackupKind,
  type BackupResult,
} from "./backup";
import { copyReminder, dueAgain, knownCopyOverdue, reminderDue } from "./backup-reminder";
import {
  BACKUP_STATUS_FILE_NAME,
  readLatestBackupStatus,
  recordBackup,
  type BackupStatus,
  type BackupStatusFiles,
} from "./backup-status";
import { servesRequests, waitForSql } from "./db";
import { applyDatabaseSchema } from "./db-apply";
import {
  APPLY_DATABASE_FLAG,
  DEPLOY_FAILED,
  DEPLOY_NOT_PROVISIONED,
  DEPLOY_OK,
  runDatabaseDeploy,
  wantsDatabaseDeploy,
} from "./db-deploy";
import { describeSchemaState, readSchemaState, schemaStampId } from "./db-schema-state";
import { copyFolderAdvice, openBackupFolder, openFolderChecks } from "./backup-folder";
import { canVerifyBackups } from "./backup-permission";
import { createDbWatchdog } from "./db-watchdog";
import { createDatabaseRecovery, type DatabaseRecovery } from "./db-recovery";
import { registerDatabaseIpc } from "./database-ipc";
import { registerLocalPathIpc, registerPickLocalPathIpc } from "./local-path";
import { hasRemoteReparseTargetFs, isRemoteDriveWin32, lstatKindFs } from "./local-path-win";
import { mainFrameFromApp } from "./sender-gate";
import { endRun, nothingOpen } from "./run-marker";
import { bundledPageUrl, registerBundledPageScheme, serveBundledPages } from "./bundled-page";
import { contextMenuTemplate, type ContextMenuPageExtras } from "./context-menu";
import { createExclusive, singleEntry } from "./exclusive";
import { GrammarChecker } from "./grammar";
import {
  CROSS_LINK_COMPLETE_CHANNEL,
  CROSS_LINK_START_CHANNEL,
  LICENCE_APP_CHANNELS,
  PAGE_NOTE_OPEN_CHANNEL,
  PRINT_PREVIEW_CHANNEL,
  SAVE_WORK_CHANNEL,
} from "./ipc-channels";
import { registerLicenceAppIpc } from "./licence/app-ipc";
import { internetNotice } from "./licence/internet-notice";
import { registerLicenceIpc, registerLicenceProblemIpc } from "./licence/ipc";
import { statusText } from "./licence/licence-text";
import type { LicenceStatus } from "./licence/policy";
import { startLicence, type LicenceSetup } from "./licence/start";
import { licenceView } from "./licence/view";
import { reminderAfter, viewChooser, type LicencePrompt } from "./licence/window-rules";
import { createLogger, describeError, errorMessage, redactUserPaths, singleLine } from "./log";
import { APP_BETA, APP_ID, APP_NAME, carryOverProfile, programDataDir } from "./app-folders";
import {
  ConfigAccessDeniedError,
  machineConfigPath,
  readMachineConfig,
  type MachineConfig,
} from "./machine-config";
import { currentUserSid } from "./user-sid";
import { NextServer } from "./next-server";
import { DESKTOP_TOKEN_HEADER } from "./next-bootstrap";
import { verifyResourceIntegrity } from "./integrity";
import { paths } from "./paths";
import { allowPermission } from "./permissions";
import { CLOSE_PREVIEW_QUESTION, createPrintPreview, tempPdfFiles } from "./print-preview";
import { createSavePage } from "./save-page";
import {
  dialectFor,
  grammarFixes,
  paragraphAtCaret,
  spellingLanguage,
  writtenEnglish,
  type Paragraph,
} from "./proofing";
import {
  getServiceState,
  isListening,
  ApprovalDeclinedError,
  runElevatedApproval,
  runElevatedRepair,
  runElevatedServiceRepair,
  startService,
} from "./sql-service";
import { messages } from "../src/lib/messages";
import {
  destroyTray,
  initTray,
  setTrayCopyOverdue,
  setTrayLicensed,
  setTrayUpdateActions,
  setTrayUpdateReady,
  showTrayHint,
  showTrayNotice,
} from "./tray";
import { setupAutoUpdater } from "./updater";
import { restoreSources, restoreUploads } from "./uploads-mirror";
import { countMissingAttachments } from "./attachment-check";
import { elevatedStaging } from "./restore-elevated";
import { SettingsStore, isSafeBackupCopyDir } from "./user-settings";
import { detachedPlacement, type Placement } from "./window-placement";
import { windowTitle } from "./window-title";

// A fixed, explicit profile folder (otherwise Electron derives it from the
// package name). Must be set before anything touches app paths.
const profileCopyFailure = carryOverProfile(app.getPath("appData"));
app.setName(APP_NAME);
app.setPath("userData", path.join(app.getPath("appData"), APP_NAME));
app.setAppUserModelId(APP_ID);

const log = createLogger(path.join(app.getPath("userData"), "logs"));
if (profileCopyFailure) log.warn(`Old settings not copied, starting fresh: ${profileCopyFailure}`);
const settings = new SettingsStore(app.getPath("userData"));

const BACKUP_INTERVAL_MS = 24 * 60 * 60_000;
const BACKUP_CHECK_MS = 60 * 60_000;
const IDLE_SWEEP_DELAY_MS = 5 * 60_000;
const IDLE_SWEEP_INTERVAL_MS = 24 * 60 * 60_000;
const DB_CHECK_MS = 30_000;

const grammar = new GrammarChecker({
  fork: () => {
    const child = utilityProcess.fork(path.join(__dirname, "grammar-worker.js"), [], {
      serviceName: "Modulus grammar check",
    });
    return {
      postMessage: (message) => child.postMessage(message),
      kill: () => child.kill(),
      onMessage: (listener) => void child.on("message", listener),
      onExit: (listener) => void child.on("exit", listener),
    };
  },
  readWasm: () => fs.promises.readFile(path.join(__dirname, "harper_wasm_slim_bg.wasm")),
  dialect: dialectFor(writtenEnglish(app.getPreferredSystemLanguages())),
  warn: (message) => log.warn(message),
});

let config: MachineConfig | null = null;
let server: NextServer | null = null;
let calendarFeed: CalendarFeedServer | null = null;
let calendarSignIn: CalendarCallbackListener | null = null;
let calendarSignInPort: number | null = null;
const listenForCalendarSignIn = (port: number): CalendarCallbackListener =>
  calendarCallbackListener({
    port,
    onCallback: (query) => {
      if (!server || !mainWindow) return;
      showMain();
      // Never loads the reply into the window: an open form would be lost or would block it.
      const page = mainWindow.webContents;
      void finishCalendarSignIn(page, server.url, query).then((text) => {
        if (!text) return;
        void tellSignInStopped(page);
        return message("info", messages.calendarDesktop.title, text);
      });
    },
    onError: (err) => {
      log.warn(`[calendar-sync] sign-in listener: ${describeError(err)}`);
      void message(
        "warning",
        "Calendar not connected",
        "The calendar sign-in could not start.",
        "Close Modulus, open it again, then connect the calendar.",
      );
    },
  });
let databaseRecovery: DatabaseRecovery | null = null;
let databaseRequest: Promise<boolean> | undefined;
let repairOffered = false;
const showPrintPreview = createPrintPreview({
  ...tempPdfFiles(app.getPath("temp")),
  openWindow: (options) => new BrowserWindow({ ...options, icon: paths.icon }),
  confirmClose: async (win) =>
    (await dialog.showMessageBox(win, CLOSE_PREVIEW_QUESTION)).response === 0,
  closingWithoutAsking: () => quitting,
});
const savePage = createSavePage({
  async chooseFile(defaultName, parent) {
    const options = {
      title: "Save page as PDF",
      defaultPath: path.join(app.getPath("documents"), defaultName),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    };
    const { canceled, filePath } = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options);
    return canceled ? undefined : filePath;
  },
  writeFile: (file, pdf) => fs.promises.writeFile(file, pdf),
});
let mainWindow: BrowserWindow | null = null;
const appWindows = new Set<BrowserWindow>();
let licenceWindow: BrowserWindow | null = null;
let chooseLicenceView: ((feedback: boolean) => void) | null = null;
let licenceSetup: LicenceSetup | null = null;
let licencePrompt: LicencePrompt = "starting";
let splash: BrowserWindow | null = null;
let quitting = false;
const desktopToken = crypto.randomBytes(32).toString("hex");
/** Backups and restores, one at a time; `backups.current()` is non-null while one runs or waits. */
const backups = createExclusive();

process.on("uncaughtException", (err) => log.error("uncaughtException", err));
process.on("unhandledRejection", (err) => log.error("unhandledRejection", err));

// ---------------------------------------------------------------------------
async function loadArgon2(): Promise<Argon2Like> {
  // Verify standalone resources before executing native/JS modules from disk.
  await verifyResourceIntegrity();
  // argon2 is a native module already shipped (and loadable) inside the Next
  // standalone bundle — reuse it instead of packing a second copy.
  const req = createRequire(path.join(paths.standaloneDir, "server.js"));
  return req("argon2") as Argon2Like;
}

function setSplashStatus(message: string): void {
  log.info(`[startup] ${message}`);
  if (!splash || splash.isDestroyed() || splash.webContents.isDestroyed()) return;
  splash.webContents
    .executeJavaScript(`document.getElementById('status').textContent = ${JSON.stringify(message)}`)
    .catch(() => undefined);
}

function hideSplash(): void {
  if (splash && !splash.isDestroyed()) splash.hide();
}

function showSplash(): void {
  if (splash && !splash.isDestroyed()) splash.show();
}

function closeSplash(): void {
  const win = splash;
  splash = null;
  if (win && !win.isDestroyed()) win.close();
}

function reloadAllAppWindows(serverUrl: string): void {
  let nextOrigin: string;
  try {
    nextOrigin = new URL(serverUrl).origin;
  } catch {
    nextOrigin = serverUrl;
  }
  for (const win of appWindows) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    let target = serverUrl;
    try {
      const current = new URL(win.webContents.getURL());
      if (current.protocol === "http:" || current.protocol === "https:") {
        target = `${nextOrigin}${current.pathname}${current.search}${current.hash}`;
      }
    } catch {
      /* keep serverUrl */
    }
    win.loadURL(target).catch(() => undefined);
  }
}

function relaunchAndExit(): void {
  quitting = true;
  grammar.stop();
  server?.stop();
  licenceSetup?.stop();
  destroyTray();
  app.releaseSingleInstanceLock();
  app.relaunch();
  app.exit(0);
}

async function boundedRealPath(target: string, timeoutMs = 5_000): Promise<string> {
  const realpathFn =
    (
      fs.promises.realpath as typeof fs.promises.realpath & {
        native?: (p: string) => Promise<string>;
      }
    ).native ?? fs.promises.realpath;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      realpathFn(target),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Path resolution timed out.")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function createSplash(): BrowserWindow {
  const win = new BrowserWindow({
    width: 480,
    height: 360,
    frame: false,
    resizable: false,
    show: true,
    backgroundColor: "#0f172a",
    icon: paths.icon,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-redirect", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("closed", () => {
    if (splash === win) splash = null;
  });
  win
    .loadURL(bundledPageUrl("splash.html"))
    .catch((err) => log.warn(`[splash] load failed: ${describeError(err)}`));
  return win;
}

const appWindowOptions = {
  minWidth: 360,
  minHeight: 600,
  title: "Modulus",
  icon: paths.icon,
  autoHideMenuBar: true,
  webPreferences: {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    preload: paths.preload,
  },
} satisfies BrowserWindowConstructorOptions;

/** The title bar shows the page's own title, without the app name the sidebar already shows. */
function keepTitlesShort(win: BrowserWindow): void {
  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    win.setTitle(windowTitle(title, app.getName()));
  });
}

/** The one way out of the app: web and mail addresses only, opened by the system. */
function openExternally(target: string, waitingPage?: WebContents): void {
  if (/[\u0000-\u0020\u007f-\u009f]/.test(target)) return;
  try {
    const parsed = new URL(target);
    if (
      (parsed.protocol !== "http:" &&
        parsed.protocol !== "https:" &&
        parsed.protocol !== "mailto:") ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.hostname)
    ) {
      return;
    }
  } catch {
    return;
  }
  const isCalendarLink =
    calendarSignInPort !== null && calendarSignInReply(target, calendarSignInPort) !== null;
  void (calendarSignIn?.watch(target) ?? Promise.resolve(true)).then((ready) => {
    if (!ready) {
      if (isCalendarLink && waitingPage) void tellSignInStopped(waitingPage);
      return;
    }
    if (/^https?:\/\//i.test(target) || /^mailto:/i.test(target))
      shell.openExternal(target).catch(() => {
        if (isCalendarLink) {
          if (waitingPage) void tellSignInStopped(waitingPage);
          const copy = messages.calendarDesktop;
          void message("warning", copy.browserTitle, copy.browserFailed, copy.browserDetail);
        }
      });
  });
}

/**
 * Only our own local server is shown in-app; anything else opens in the browser.
 * A page of ours asking for a new window ("Open in new window", Shift/Ctrl-click)
 * gets a detached window of its own, which the user can move to another display.
 */
function guardContents(contents: WebContents, origin: string): void {
  letLeave(contents, {
    ask: () => {
      const owner = BrowserWindow.fromWebContents(contents);
      if (!owner) return false;
      // Quit from the tray reaches a window that is hidden.
      owner.show();
      return dialog.showMessageBoxSync(owner, LEAVE_QUESTION) === 1;
    },
    stayed: () => {
      quitting = false;
    },
  });
  const isOwn = (target: string) => {
    try {
      return new URL(target).origin === new URL(server?.url ?? origin).origin;
    } catch {
      return false;
    }
  };
  let placement: Placement | null = null;
  contents.setWindowOpenHandler(({ url: target }) => {
    if (!isOwn(target)) {
      openExternally(target, contents);
      return { action: "deny" };
    }
    placement = detachedWindowPlacement();
    return {
      action: "allow",
      overrideBrowserWindowOptions: { ...appWindowOptions, ...placement.bounds },
    };
  });
  contents.on("did-create-window", (child) => {
    appWindows.add(child);
    if (placement?.maximized) child.maximize();
    placement = null;
    keepTitlesShort(child);
    guardContents(child.webContents, origin);
    child.on("close", () => {
      settings.set({
        detachedWindow: { bounds: child.getNormalBounds(), maximized: child.isMaximized() },
      });
    });
    child.on("closed", () => {
      appWindows.delete(child);
      endRunWhenNothingOpen();
    });
  });
  contents.on("will-navigate", (e, target) => {
    if (!isOwn(target)) {
      e.preventDefault();
      openExternally(target, contents);
    }
  });
  contents.on("will-redirect", (e, target) => {
    if (!isOwn(target)) e.preventDefault();
  });
  contents.on("context-menu", (_e, params) => {
    void showContextMenu(contents, params).catch((err) =>
      log.warn(`[context-menu] ${describeError(err)}`),
    );
  });
}

function inPage(contents: WebContents, select: Parameters<typeof paragraphAtCaret>[0]) {
  return contents.executeJavaScript(
    `(${paragraphAtCaret.toString()})(${JSON.stringify(select)})`,
  ) as Promise<ReturnType<typeof paragraphAtCaret>>;
}

async function readPageContextExtras(contents: WebContents): Promise<ContextMenuPageExtras | null> {
  if (contents.isDestroyed()) return null;
  try {
    const raw = await contents.executeJavaScript(
      "document.documentElement?.dataset?.pmContextMenu ?? null",
    );
    if (typeof raw !== "string" || !raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      canAddNote: parsed.canAddNote === true,
      canAddLink: parsed.canAddLink === true,
      canCompleteLink: parsed.canCompleteLink === true,
      pendingLabel:
        typeof parsed.pendingLabel === "string" ? parsed.pendingLabel.slice(0, 40) : null,
      fromSelection: parsed.fromSelection === true,
    };
  } catch {
    return null;
  }
}

/** Electron has no right-click menu of its own; this one adds spelling and grammar (ADR-0049). */
async function showContextMenu(contents: WebContents, params: ContextMenuParams): Promise<void> {
  const checking = settings.get().checkSpelling;
  const appPage = isAppPage(contents);
  const paragraph = params.isEditable ? ((await inPage(contents, null)) as Paragraph | null) : null;
  const hasSelection = params.selectionText.trim() !== "";
  const pageExtras =
    appPage && (!params.isEditable || hasSelection) ? await readPageContextExtras(contents) : null;
  let fixes: { label: string; apply(): void }[] | "loading" = [];
  if (paragraph && checking) {
    const issues = paragraph.text.trim() ? await grammar.check(paragraph.text) : [];
    if (issues === null) fixes = "loading";
    else {
      fixes = grammarFixes(issues, paragraph.caret).map((fix) => ({
        label: fix.label,
        apply: () => {
          if (contents.isDestroyed()) return;
          void inPage(contents, { text: paragraph.text, start: fix.start, end: fix.end }).then(
            (selected) => {
              if (selected !== true || contents.isDestroyed()) return;
              if (fix.text) void contents.insertText(fix.text);
              else contents.delete();
            },
            () => undefined,
          );
        },
      }));
    }
  }
  const template = contextMenuTemplate(
    {
      isEditable: params.isEditable,
      checkable: paragraph !== null,
      hasSelection,
      linkURL: params.linkURL,
      misspelledWord: params.misspelledWord,
      dictionarySuggestions: params.dictionarySuggestions,
      editFlags: params.editFlags,
      checking,
      grammar: fixes,
      appPage,
      pageExtras,
    },
    {
      replaceMisspelling: (word) => {
        if (!contents.isDestroyed()) contents.replaceMisspelling(word);
      },
      addToDictionary: (word) => {
        if (!contents.isDestroyed()) contents.session.addWordToSpellCheckerDictionary(word);
      },
      copyLink: () => clipboard.writeText(params.linkURL),
      setChecking: (on) => {
        settings.set({ checkSpelling: on });
        if (!contents.isDestroyed()) contents.session.setSpellCheckerEnabled(on);
        if (on) grammar.warm();
        else grammar.stop();
      },
      printPage: () => {
        if (contents.isDestroyed()) return;
        void showPrintPreview(contents).catch((err) => pageFailed("print", err));
      },
      saveWork: () => {
        if (!contents.isDestroyed()) contents.send(SAVE_WORK_CHANNEL);
      },
      savePageAsPdf: () => {
        if (contents.isDestroyed()) return;
        void savePage(contents, BrowserWindow.fromWebContents(contents) ?? undefined).catch((err) =>
          pageFailed("save", err),
        );
      },
      addPageNote: () => {
        if (!contents.isDestroyed()) contents.send(PAGE_NOTE_OPEN_CHANNEL);
      },
      addCrossLink: () => {
        if (!contents.isDestroyed()) contents.send(CROSS_LINK_START_CHANNEL);
      },
      completeCrossLink: () => {
        if (!contents.isDestroyed()) contents.send(CROSS_LINK_COMPLETE_CHANNEL);
      },
    },
  );
  if (template.length && !contents.isDestroyed()) Menu.buildFromTemplate(template).popup();
}

function isAppPage(contents: WebContents): boolean {
  try {
    return !!server?.url && new URL(contents.getURL()).origin === new URL(server.url).origin;
  } catch {
    return false;
  }
}

function pageFailed(what: "print" | "save", err: unknown): void {
  log.warn(`[page-${what}] ${describeError(err)}`);
  void message(
    "error",
    APP_NAME,
    what === "print" ? "The page could not be printed." : "The page could not be saved.",
    errorMessage(err),
  ).catch(() => undefined);
}

function detachedWindowPlacement(): Placement {
  const mainBounds = mainWindow?.getNormalBounds() ?? { x: 0, y: 0, width: 1280, height: 800 };
  return detachedPlacement({
    saved: settings.get().detachedWindow,
    workAreas: screen.getAllDisplays().map((display) => display.workArea),
    mainArea: screen.getDisplayMatching(mainBounds).workArea,
    mainBounds,
  });
}

function createMainWindow(url: string): BrowserWindow {
  const win = new BrowserWindow({
    ...appWindowOptions,
    width: 1280,
    height: 800,
    show: false,
  });
  appWindows.add(win);
  keepTitlesShort(win);
  guardContents(win.webContents, new URL(url).origin);

  win.on("focus", () => {
    if (settings.get().checkSpelling) grammar.warm();
  });
  win.once("ready-to-show", () => {
    closeSplash();
    win.show();
  });
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    endRunWhenNothingOpen();
    if (!settings.get().trayHintShown) {
      showTrayHint();
      settings.set({ trayHintShown: true });
    }
  });
  win.on("closed", () => {
    appWindows.delete(win);
    mainWindow = null;
  });
  win.loadURL(url).catch((err) => log.error("[window] load failed", err));
  return win;
}

function endRunWhenNothingOpen(): void {
  if (nothingOpen(appWindows)) void endRun(session.defaultSession.cookies, server?.url);
}

/** On screen: not minimized, and not closed to the tray. */
function mainWindowOpen(): boolean {
  return !!mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized();
}

/** Someone is working in Modulus now, so a question does not land on top of other work. */
function attended(): boolean {
  return BrowserWindow.getFocusedWindow() !== null;
}

function showMain(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function openLicenceWindow(view?: "feedback"): void {
  if (licenceWindow) {
    chooseLicenceView?.(view === "feedback");
    if (licenceWindow.isMinimized()) licenceWindow.restore();
    licenceWindow.show();
    licenceWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 480,
    height: 560,
    title: "Modulus",
    icon: paths.icon,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: paths.licencePreload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("will-redirect", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    licenceWindow = null;
    const manager = licenceSetup?.manager;
    if (manager) setTrayLicensed(manager.licence() !== null);
  });
  licenceWindow = win;
  chooseLicenceView = viewChooser(win.webContents);
  const url = bundledPageUrl("licence.html", view ? { view } : {});
  void win.loadURL(url).catch((err) => {
    log.error("[licence] load failed", err);
    if (win.isDestroyed()) return;
    win.destroy();
    void message("error", APP_NAME, "The licence window could not be opened.");
  });
}

/** The badge, Settings and the Licence window read the licence again. */
function refreshLicenceViews(): void {
  for (const win of [...appWindows, licenceWindow]) {
    win?.webContents.send(LICENCE_APP_CHANNELS.changed);
  }
}

function onLicenceStatus(status: LicenceStatus): void {
  setTrayLicensed(status !== "unlicensed" && status !== "off");
  refreshLicenceViews();
  const reminder = reminderAfter(status, licencePrompt, {
    exists: !!mainWindow,
    // Minimised counts as at work: a window on restore would land over what was being typed.
    atWork: !!mainWindow && (mainWindow.isMinimized() || mainWindow.isVisible()),
  });
  licencePrompt = reminder.prompt;
  if (reminder.notice) noticeLicence();
}

/** While someone is at work, a window over it would take what they are typing. */
function noticeLicence(): void {
  const manager = licenceSetup?.manager;
  if (manager && !licenceWindow) showTrayNotice(APP_NAME, statusText(licenceView(manager)));
}

/** A licence reminder that came up while Modulus was in the tray waits for it to be opened. */
function openDueLicencePrompt(): void {
  if (licencePrompt !== "due") return;
  licencePrompt = "live";
  openLicenceWindow();
}

type MessageType = "info" | "warning" | "error";

async function message(type: MessageType, title: string, text: string, detail?: string) {
  await messageAbout(undefined, type, title, text, detail);
}

/** A message that names one of the app's own files, with a button that shows it in its folder. */
async function messageAbout(
  namedFile: string | undefined,
  type: MessageType,
  title: string,
  text: string,
  detail?: string,
) {
  const { openFolder, close } = messages.desktopBackup;
  const buttons = namedFile ? [openFolder, close] : [close];
  const last = buttons.length - 1;
  const opts = { type, title, message: text, detail, buttons, defaultId: last, cancelId: last };
  const { response } = mainWindow?.isVisible()
    ? await dialog.showMessageBox(mainWindow, opts)
    : await dialog.showMessageBox(opts);
  if (namedFile && response !== last) shell.showItemInFolder(namedFile);
}

async function showNewAdminPassword(password: string, reason: string): Promise<void> {
  await showAdminCredentials(
    {
      ask: (options) =>
        mainWindowOpen() && mainWindow
          ? dialog.showMessageBox(mainWindow, options)
          : dialog.showMessageBox(options),
      copyText: (text) => clipboard.writeText(text),
    },
    password,
    reason,
  );
}

/** From the sign-in page: a lost administrator password, replaced once Windows approves it. */
async function recoverAdminPasswordAction(): Promise<void> {
  const cfg = config;
  const copy = messages.desktopAdmin;
  if (!cfg || quitting) return;
  try {
    await recoverAdminPassword({
      confirm: async () => {
        const options: Electron.MessageBoxOptions = {
          type: "question",
          title: copy.title,
          message: copy.recoverQuestion,
          detail: `${copy.recoverApproval} ${copy.recoverKept}\n\n${copy.recoverEffect}\n\n${copy.recoverOthers}`,
          buttons: [copy.recoverContinue, copy.cancel],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        };
        const { response } =
          mainWindowOpen() && mainWindow
            ? await dialog.showMessageBox(mainWindow, options)
            : await dialog.showMessageBox(options);
        return response === 0;
      },
      databaseReady: ensureRuntimeDatabase,
      approve: () => runElevatedApproval(paths.provisionScript, log, APP_BETA, app.isPackaged),
      // Never while a restore is swapping the data underneath it.
      reset: () => backups.run(async () => resetAdminPassword(cfg.sql, await loadArgon2(), log)),
      show: (password) => showNewAdminPassword(password, copy.recovered),
    });
  } catch (err) {
    log.error("[admin] password recovery failed", err);
    const declined = err instanceof ApprovalDeclinedError;
    await message(
      declined ? "info" : "error",
      copy.title,
      declined ? copy.declined : copy.recoverFailed,
      declined ? copy.declinedDetail : describeError(err),
    );
  }
}

/**
 * Attachment downloads. Electron has no download bar, so a failed download
 * would end silently after the Save dialog: the server answers 404 when a
 * stored file is gone, and cuts the response off when its bytes changed
 * (ADR-0026 §3). A cut-off download is only "interrupted" (resumable, never
 * done), so end it. Say so either way; a cancelled Save dialog stays quiet.
 */
function sanitizeDownloadUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return singleLine(`${parsed.origin}${parsed.pathname}`);
  } catch {
    return singleLine(rawUrl.split(/[?#]/, 1)[0] ?? "");
  }
}

function watchDownloads(): void {
  session.defaultSession.on("will-download", (_e, item) => {
    const name = item.getFilename();
    item.setSaveDialogOptions({ title: `Save ${name}` });
    let reported = false;
    const failed = () => {
      if (reported) return;
      reported = true;
      log.warn(
        `[download] ${singleLine(name)}: interrupted (${sanitizeDownloadUrl(item.getURL())})`,
      );
      void message(
        "warning",
        "Download failed",
        `${name} could not be downloaded.`,
        "The stored file may have been changed, damaged or removed on this PC. " +
          "Ask your administrator to restore it from a backup.",
      );
    };
    item.on("updated", (_e2, state) => {
      if (state !== "interrupted") return;
      failed();
      item.cancel();
    });
    item.once("done", (_e2, state) => {
      if (state === "interrupted") failed();
    });
  });
}

// ---------------------------------------------------------------------------
// Database engine readiness (with an elevated repair path).

function configureDatabaseRecovery(cfg: MachineConfig): DatabaseRecovery {
  const local = ["127.0.0.1", "localhost", "::1"].includes(cfg.sql.host.toLowerCase());
  const recovery = createDatabaseRecovery({
    reachable: () => isListening(cfg.sql.host, cfg.sql.port),
    serviceState: () =>
      local ? getServiceState(cfg.sql.instanceName) : Promise.resolve("unknown"),
    startService: () => startService(cfg.sql.instanceName, log),
    waitForSql: () => waitForSql(cfg.sql, 90_000),
    serves: () => servesRequests(cfg.sql),
    repairService: async () => {
      const copy = messages.desktopDatabase;
      // Closed to the tray while the connection was being checked: nobody is waiting for this.
      const parent = BrowserWindow.getFocusedWindow() ?? (mainWindowOpen() ? mainWindow : null);
      if (!local || !parent) return false;
      repairOffered = true;
      hideSplash();
      const { response } = await dialog.showMessageBox(parent, {
        type: "warning",
        title: copy.title,
        message: copy.repairNeeded,
        detail: copy.permission,
        buttons: [copy.repair, copy.later],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (response === 0 && !quitting) showSplash();
      if (response !== 0 || quitting) return false;
      try {
        const code = await runElevatedServiceRepair(
          paths.provisionScript,
          paths.sqlInstaller,
          {
            instanceName: cfg.sql.instanceName,
            port: cfg.sql.port,
            dataRoot: path.dirname(machineConfigPath(app.isPackaged)),
          },
          log,
          APP_BETA,
          app.isPackaged,
        );
        if (code !== 0) throw new Error(`Service repair failed (code ${code}).`);
        await waitForSql(cfg.sql, 90_000);
        return true;
      } catch (err) {
        log.error("[database] service repair failed", err);
        hideSplash();
        const { response: action } = await dialog.showMessageBox({
          type: "warning",
          title: copy.title,
          message: copy.failed,
          detail: copy.support,
          buttons: [copy.copyDetails, copy.close],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        showSplash();
        if (action === 0) {
          clipboard.writeText(
            [
              `Modulus ${app.getVersion()}`,
              new Date().toISOString(),
              `Database service: MSSQL$${cfg.sql.instanceName}`,
              `Application log: ${redactUserPaths(log.file)}`,
              `Repair log: ${path.join(
                path.dirname(machineConfigPath(app.isPackaged)),
                "logs",
                "provision.log",
              )}`,
            ].join("\n"),
          );
        }
        return false;
      }
    },
    log,
  });
  databaseRecovery = recovery;
  return recovery;
}

/** An explicit sign-in or the once-per-outage offer; shared with any pending request. */
function ensureRuntimeDatabase(): Promise<boolean> {
  if (databaseRequest) return databaseRequest;
  // Keep user-facing repair dialogs outside the backups lock so an open modal never blocks quit or backups.
  databaseRequest = (async () => {
    const ready = await backups.run(async () => {
      const recovery = databaseRecovery;
      if (quitting || !recovery) return false;
      return recovery.ensureReady();
    });
    if (ready || quitting || !databaseRecovery) return ready;
    return databaseRecovery.repair();
  })().finally(() => {
    databaseRequest = undefined;
  });
  return databaseRequest;
}

async function ensureDatabaseEngine(): Promise<MachineConfig> {
  try {
    const cfg = readMachineConfig(machineConfigPath(app.isPackaged), {
      packaged: app.isPackaged,
    });
    setSplashStatus(messages.auth.connecting);
    if (!(await configureDatabaseRecovery(cfg).ensureReady())) {
      throw new Error("The database connection could not be restored automatically.");
    }
    return cfg;
  } catch (err) {
    log.error("[startup] database engine not ready", err);
    if (err instanceof ConfigAccessDeniedError) return approveThisWindowsUser();
    hideSplash();
    const { response } = await dialog.showMessageBox({
      type: "warning",
      title: messages.desktopDatabase.title,
      message: messages.desktopDatabase.repairNeeded,
      detail: messages.desktopDatabase.permission,
      buttons: [messages.desktopDatabase.repair, "Quit"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) throw new Error("Database setup was not completed.");
    showSplash();
    setSplashStatus("Repairing the database engine (this can take several minutes)…");
    const code = await repairWithApproval();
    if (code !== 0) {
      throw new Error(`Database repair failed (code ${code}). Details: ${provisionLog()}`);
    }
    const cfg = readMachineConfig(machineConfigPath(app.isPackaged), {
      packaged: app.isPackaged,
    });
    if (!(await configureDatabaseRecovery(cfg).ensureReady())) {
      throw new Error("The database connection could not be restored after setup.");
    }
    return cfg;
  }
}

function provisionLog(): string {
  return path.join(programDataDir(), "logs", "provision.log");
}

/**
 * Keeps Windows from putting the PC to sleep on its own while `work` runs: setting up the engine
 * or the data takes minutes, and a sleep in the middle leaves it part-way. Closing the lid or
 * pressing the power button still sleeps the PC; ensureSchemaDeployed recovers from that.
 */
async function whileAwake<T>(work: () => Promise<T>): Promise<T> {
  const blocker = powerSaveBlocker.start("prevent-app-suspension");
  try {
    return await work();
  } finally {
    powerSaveBlocker.stop(blocker);
  }
}

/**
 * Every repair rewrites machine.json for the people allowed to read it, so the one who clicked
 * Repair is approved in the same run; without that the repair would lock them out of their own file.
 */
async function repairWithApproval(): Promise<number> {
  const sid = await currentUserSid();
  if (!sid) log.warn("[repair] this Windows user could not be identified: nobody is approved");
  return whileAwake(() =>
    runElevatedRepair(
      paths.provisionScript,
      paths.sqlInstaller,
      log,
      APP_BETA,
      app.isPackaged,
      sid,
    ),
  );
}

/** machine.json is there but this user may not read it: one approval, then at most one re-read. */
async function approveThisWindowsUser(): Promise<MachineConfig> {
  const copy = messages.desktopDatabase;
  hideSplash();
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: copy.title,
    message: copy.accessNeeded,
    detail: copy.accessPermission,
    buttons: [copy.accessApprove, "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) throw new Error("This Windows user was not approved.");
  showSplash();
  setSplashStatus(copy.accessApproving);
  const code = await repairWithApproval();
  if (code !== 0) throw new Error(`Approval failed (code ${code}). Details: ${provisionLog()}`);
  try {
    const cfg = readMachineConfig(machineConfigPath(app.isPackaged), {
      packaged: app.isPackaged,
    });
    if (!(await configureDatabaseRecovery(cfg).ensureReady())) {
      throw new Error("The database connection could not be restored after approval.");
    }
    return cfg;
  } catch (err) {
    if (err instanceof ConfigAccessDeniedError) {
      hideSplash();
      await message("warning", copy.title, copy.accessSignOut);
    }
    throw err;
  }
}

/**
 * A machine.json without the access group was readable by every local user. One offer per day
 * until a Repair has restricted it (the repair also replaces the passwords); never blocks start-up.
 */
async function offerConfigSecuring(cfg: MachineConfig): Promise<MachineConfig> {
  if (!app.isPackaged || cfg.accessGroup) return cfg;
  const today = new Date().toISOString().slice(0, 10);
  if (settings.get().configSecureOfferedOn === today) return cfg;
  settings.set({ configSecureOfferedOn: today });
  const copy = messages.desktopDatabase;
  hideSplash();
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: copy.title,
    message: copy.secureNeeded,
    detail: copy.secureDetail,
    buttons: [copy.secureNow, copy.later],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  showSplash();
  if (response !== 0) return cfg;
  setSplashStatus(copy.securing);
  try {
    if ((await repairWithApproval()) === 0) {
      relaunchAndExit();
      return cfg;
    }
    log.warn("[config] restricting machine.json did not complete");
  } catch (err) {
    log.warn(`[config] restricting machine.json did not complete: ${describeError(err)}`);
  }
  return cfg;
}

/**
 * A PC set up by an earlier build carries a login that cannot verify or restore
 * a backup (backup-permission.ts). Provisioning puts it right, but the installer
 * runs provisioning only on a PC with no database engine yet, so no update fixes
 * this on its own and the offer has to come from here.
 *
 * It never blocks: the client's staff are standard users who may have nobody to
 * approve it, and a PC whose backups go unchecked still opens and still works.
 */
async function offerBackupPermission(cfg: MachineConfig): Promise<void> {
  if (!app.isPackaged) return;
  if ((await canVerifyBackups(cfg.sql)) !== false) return;
  log.error("[backup] this PC's database login cannot verify or restore a backup");
  const today = new Date().toISOString().slice(0, 10);
  if (settings.get().backupPermissionOfferedOn === today) return;
  settings.set({ backupPermissionOfferedOn: today });
  const copy = messages.desktopDatabase;
  hideSplash();
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: copy.title,
    message: copy.backupPermissionNeeded,
    detail: copy.backupPermissionDetail,
    buttons: [copy.backupPermissionFix, copy.later],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  showSplash();
  if (response !== 0 || quitting) return;
  setSplashStatus(copy.backupPermissionFixing);
  try {
    // Provisioning rewrites machine.json, so the app reads it again from the start
    // rather than carry a copy that may no longer open the database.
    if ((await repairWithApproval()) === 0) {
      relaunchAndExit();
      return;
    }
    log.warn("[backup] the repair did not restore the backup check");
  } catch (err) {
    log.warn(`[backup] the repair did not complete: ${describeError(err)}`);
  }
}

// ---------------------------------------------------------------------------
// Attachments folder (ADR-0026 §9). A PC provisioned before F1 has no
// uploadsDir, and only an administrator can create it. The client's staff are
// standard users, so this never blocks the app: uploads stay off (locations
// still work), the offer comes once per Windows user at start-up, and the tray
// keeps it until it is done. IT can also run provision.ps1 (docs/DESKTOP.md).

/** Elevated provisioning (idempotent), then machine.json again; throws when it fails. */
async function setUpAttachmentsFolder(): Promise<MachineConfig> {
  const code = await repairWithApproval();
  if (code !== 0) throw new Error(`Setup failed (code ${code}). Details: ${provisionLog()}`);
  const cfg = readMachineConfig(machineConfigPath(app.isPackaged), {
    packaged: app.isPackaged,
  });
  if (!cfg.uploadsDir) {
    throw new Error(`Setup finished without an attachments folder. Details: ${provisionLog()}`);
  }
  return cfg;
}

/** The one start-up offer per Windows user; returns the config to run with. */
async function offerAttachmentsSetup(cfg: MachineConfig): Promise<MachineConfig> {
  if (cfg.uploadsDir) return cfg;
  log.info("[attachments] no uploads folder on this PC: uploads are off");
  if (settings.get().attachmentsSetupOffered) return cfg;
  settings.set({ attachmentsSetupOffered: true });
  hideSplash();
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Attachments need a one-time setup",
    message: "Turning on file attachments needs a Windows administrator, once on this PC.",
    detail:
      "If you are not an administrator, click Later. Everything else works, and your IT " +
      'administrator can turn attachments on from the tray menu ("Set up attachments") or remotely.',
    buttons: ["Set up now", "Later"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  showSplash();
  if (response !== 0) return cfg;
  setSplashStatus("Setting up attachments…");
  try {
    return await setUpAttachmentsFolder();
  } catch (err) {
    log.error("[attachments] setup failed", err);
    hideSplash();
    await message(
      "warning",
      "Attachments are still off",
      "Attachments could not be set up. Everything else works.",
      `${errorMessage(err)}\n\nTray menu → "Set up attachments (administrator)…" tries again.`,
    );
    showSplash();
    return cfg;
  }
}

/** Non-blocking one-time offer per Windows user when machine.json predates sqlWeb. */
async function offerSqlWebSetup(cfg: MachineConfig): Promise<MachineConfig> {
  if (cfg.sqlWeb) return cfg;
  log.warn(
    "[sql-web] machine.json has no sqlWeb login; NextServer falls back to sql until Repair is run",
  );
  if (settings.get().sqlWebSetupOffered) return cfg;
  settings.set({ sqlWebSetupOffered: true });
  hideSplash();
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Database hardening update available",
    message: "Separating the web server database account requires a one-time Repair.",
    detail:
      "Standard users can click Later and keep working. An administrator can run Repair now " +
      "to add the least-privilege web login (pm_web).",
    buttons: ["Repair now", "Later"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  showSplash();
  if (response !== 0) return cfg;
  setSplashStatus("Updating database logins…");
  try {
    const code = await repairWithApproval();
    if (code !== 0) return cfg;
    return readMachineConfig(machineConfigPath(app.isPackaged), { packaged: app.isPackaged });
  } catch (err) {
    log.warn(`[sql-web] repair did not complete: ${describeError(err)}`);
    return cfg;
  }
}

/** Tray: set the folder up later (e.g. when IT is at the PC), then restart to use it. */
async function setUpAttachmentsAction(): Promise<void> {
  try {
    config = await setUpAttachmentsFolder();
  } catch (err) {
    log.error("[attachments] setup failed", err);
    await message("error", "Setup failed", "Attachments could not be set up.", errorMessage(err));
    return;
  }
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Attachments are set up",
    message: "Restart Modulus to start using attachments.",
    buttons: ["Restart now", "Later"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) {
    relaunchAndExit();
  }
}

// ---------------------------------------------------------------------------
// Backups

function getBackupStatusFiles(cfg: MachineConfig | null): BackupStatusFiles {
  const user = path.join(app.getPath("userData"), BACKUP_STATUS_FILE_NAME);
  return cfg
    ? { machine: path.join(path.dirname(cfg.backupDir), BACKUP_STATUS_FILE_NAME), user }
    : { user };
}

/** Every kind of backup goes through here, so the backup status sees each run. */
async function backupAndRecord(kind: BackupKind, cfg: MachineConfig): Promise<BackupResult> {
  const statusFiles = getBackupStatusFiles(cfg);
  const { backupCopyEnabled, backupCopyDir } = settings.get();
  const dataRoot = path.dirname(cfg.backupDir);
  const copyDir =
    backupCopyEnabled && isSafeBackupCopyDir(backupCopyDir, dataRoot) ? backupCopyDir : undefined;
  try {
    const result = await backupDatabase(kind, {
      target: cfg.sql,
      backupDir: cfg.backupDir,
      copyDir,
      uploadsDir: cfg.uploadsDir,
      log,
    });
    await recordBackup(statusFiles, kind, { result, copyDir }, log);
    return result;
  } catch (err) {
    await recordBackup(statusFiles, kind, { error: err }, log);
    throw err;
  }
}

async function runBackup(kind: BackupKind): Promise<BackupResult> {
  if (!config) throw new Error("Database not ready");
  const cfg = config;
  return backups.run(() => backupAndRecord(kind, cfg));
}

let backupProblemAt: Date | null = null;

/**
 * A failed automatic backup is retried every hour but brought up once a day: in a window when
 * someone is using Modulus, otherwise as a Windows notification rather than a window of its own.
 */
async function backupProblem(
  title: string,
  text: string,
  showInWindow: () => Promise<void>,
): Promise<void> {
  const now = new Date();
  if (!dueAgain(backupProblemAt, now)) return;
  backupProblemAt = now;
  if (attended()) await showInWindow();
  else showTrayNotice(title, text);
}

async function backupIfDue(): Promise<void> {
  // Not while quitting: a backup started now would hold up an update's restart.
  if (!config || quitting || backups.current()) return;
  try {
    const last = await latestBackup(config.backupDir, config.sql.database);
    if (last && Date.now() - last.time.getTime() < BACKUP_INTERVAL_MS) return;
    const result = await runBackup("daily");
    const { copyError } = result;
    if (copyError) {
      const title = "Backup copy failed";
      const text =
        "Today's backup was saved on this PC, but copying it to your backup folder failed.";
      await backupProblem(title, text, () =>
        message(
          "warning",
          title,
          text,
          `${settings.get().backupCopyDir}\n\n${copyError}\n\nUse the tray menu → "Choose backup copy folder…" to pick another location.`,
        ),
      );
    }
  } catch (err) {
    log.error("[backup] scheduled backup failed", err);
    const title = "Backup failed";
    const text = "The automatic backup failed.";
    await backupProblem(title, text, () =>
      messageAbout(log.file, "error", title, text, `${errorMessage(err)}\n\nLog: ${log.file}`),
    );
  }
}

async function backupNowAction(): Promise<void> {
  try {
    const r = await runBackup("manual");
    await messageAbout(
      r.copy ?? r.file,
      r.copyError ? "warning" : "info",
      "Backup complete",
      r.copyError ? "Backup saved on this PC, but the copy failed." : "Backup complete.",
      `${r.file}${r.copy ? `\n\nCopied to:\n${r.copy}` : ""}${r.copyError ? `\n\nCopy error: ${r.copyError}` : ""}`,
    );
  } catch (err) {
    log.error("[backup] manual backup failed", err);
    await message("error", "Backup failed", "The backup failed.", errorMessage(err));
  }
  await refreshCopyOverdue();
}

let copyRemindedAt: Date | null = null;

/** Keeps the tray's "Back up and copy now" in step with the recorded backup status. */
async function refreshCopyOverdue(): Promise<BackupStatus | null> {
  const status = await readLatestBackupStatus(getBackupStatusFiles(config));
  setTrayCopyOverdue(knownCopyOverdue(status, new Date()));
  return status;
}

/** While nothing reaches the backup copy folder: a Windows notification, at most once a day. */
async function remindIfCopyOverdue(): Promise<void> {
  if (quitting) return;
  const status = await refreshCopyOverdue();
  const now = new Date();
  if (!reminderDue(status, copyRemindedAt, now)) return;
  copyRemindedAt = now;
  const { title, content } = copyReminder(settings.get().backupCopyDir, status);
  showTrayNotice(title, content);
}

async function checkBackups(): Promise<void> {
  await backupIfDue();
  await remindIfCopyOverdue();
}

async function chooseBackupCopyFolder(): Promise<void> {
  const r = await dialog.showOpenDialog({
    title: "Where should backup copies be kept?",
    message: "Choose a folder on another drive, a mapped network drive, or a OneDrive folder.",
    defaultPath: settings.get().backupCopyDir,
    properties: ["openDirectory", "createDirectory"],
  });
  if (r.canceled || !r.filePaths[0]) return;
  const chosen = r.filePaths[0];
  const dataRoot = config ? path.dirname(config.backupDir) : undefined;
  if (!isSafeBackupCopyDir(chosen, dataRoot)) {
    await message(
      "warning",
      messages.desktopBackup.title,
      messages.desktopBackup.folderRefused,
      `${chosen}\n\n${copyFolderAdvice(chosen)}`,
    );
    return;
  }
  settings.set({ backupCopyDir: chosen, backupCopyEnabled: true, refusedCopyDir: undefined });
  log.info(`[backup] copy folder enabled and set to ${chosen}`);
  await backupNowAction();
}

/** An update can stop accepting a folder that worked before: say so once, or copies just stop. */
async function explainRefusedCopyFolder(): Promise<void> {
  const refused = settings.get().refusedCopyDir;
  if (!refused) return;
  log.warn(`[backup] copy folder no longer accepted, copying is off: ${refused}`);
  const copy = messages.desktopBackup;
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: copy.title,
    message: copy.copyStopped,
    detail: `${refused}\n\n${copyFolderAdvice(refused)}`,
    buttons: [copy.choose, copy.later],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  settings.set({ refusedCopyDir: undefined });
  if (response === 0) await chooseBackupCopyFolder();
}

async function openBackupsFolderAction(): Promise<void> {
  const { backupCopyDir, backupCopyEnabled } = settings.get();
  const problem = await openBackupFolder(backupCopyDir, backupCopyEnabled, {
    ...openFolderChecks,
    open: (dir) => shell.openPath(dir),
  });
  if (!problem) return;
  const copy = messages.desktopBackup;
  await message("info", copy.title, copy.folderNotOpened, `${backupCopyDir}\n\n${problem}`);
}

function promptAdminCredentials(): Promise<{ identity: string; password: string } | null> {
  return new Promise((resolve) => {
    const visibleParent =
      mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined;
    const win = new BrowserWindow({
      width: 400,
      height: 290,
      parent: visibleParent,
      modal: Boolean(visibleParent),
      title: "Administrator verification",
      icon: paths.icon,
      resizable: false,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true,
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("will-redirect", (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    let settled = false;
    const finish = (value: { identity: string; password: string } | null) => {
      if (settled) return;
      settled = true;
      if (!win.isDestroyed()) win.close();
      resolve(value);
    };

    win.on("page-title-updated", async (e, title) => {
      e.preventDefault();
      if (title === "CANCEL") {
        finish(null);
        return;
      }
      if (title === "SUBMIT") {
        try {
          const [identity, password] = (await win.webContents.executeJavaScript(
            "[document.getElementById('u').value, document.getElementById('p').value]",
          )) as [string, string];
          finish({ identity: String(identity ?? ""), password: String(password ?? "") });
        } catch {
          finish(null);
        }
      }
    });
    win.on("closed", () => finish(null));
    win.once("ready-to-show", () => win.show());

    const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{font-family:system-ui,sans-serif;margin:18px;background:#0f172a;color:#e2e8f0}h3{margin:0 0 8px;font-size:15px}p{margin:0 0 12px;font-size:12px;color:#94a3b8}label{display:block;font-size:12px;margin-bottom:4px}input{width:100%;box-sizing:border-box;padding:6px 8px;margin-bottom:10px;border:1px solid #334155;border-radius:4px;background:#1e293b;color:#f8fafc}.row{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}button{padding:6px 14px;border-radius:4px;border:0;cursor:pointer}.ok{background:#2563eb;color:#fff}.cancel{background:#334155;color:#e2e8f0}</style></head><body><h3>Modulus Administrator Required</h3><p>Restoring replaces all data. Enter an active Administrator account to continue.</p><form id="f"><label>Username or email</label><input id="u" autocomplete="username" autofocus required><label>Password</label><input id="p" type="password" autocomplete="current-password" required><div class="row"><button type="button" class="cancel" id="c">Cancel</button><button type="submit" class="ok">Continue</button></div></form><script>document.getElementById('c').onclick=()=>{document.title='CANCEL'};document.getElementById('f').onsubmit=(e)=>{e.preventDefault();document.title='SUBMIT'};</script></body></html>`;
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  });
}

const restoreBackoff = createBackoffTracker();

const restoreAction = singleEntry(runRestore, () =>
  message("info", "Restore backup", messages.desktopBackup.restoreBusy),
);

/** A small window saying what is being worked on; returns what closes it. */
function showWorking(text: string): () => void {
  const win = createSplash();
  win.webContents.once("did-finish-load", () => {
    void win.webContents
      .executeJavaScript(`document.getElementById('status').textContent = ${JSON.stringify(text)}`)
      .catch(() => undefined);
  });
  return () => {
    if (!win.isDestroyed()) win.close();
  };
}

async function runRestore(): Promise<void> {
  if (!config || !server) return;
  const gate = restoreBackoff.canAttempt();
  if (!gate.allowed) {
    const waitSeconds = Math.max(1, Math.ceil(gate.waitMs / 1000));
    await message(
      "warning",
      "Administrator verification temporarily locked",
      `Please wait ${waitSeconds} second(s) before attempting another restore.`,
    );
    return;
  }
  const creds = await promptAdminCredentials();
  if (!creds) return;
  const verified = await verifyAdminCredentialsWithUser(
    config.sql,
    (await loadArgon2()) as Argon2Like & Argon2VerifyLike,
    creds.identity,
    creds.password,
  );
  if (!verified.ok) {
    restoreBackoff.recordFailure();
    log.warn("[restore] administrator credential verification failed");
    await message(
      "error",
      "Administrator verification failed",
      "Only an active Modulus administrator can restore a backup.",
    );
    return;
  }
  restoreBackoff.recordSuccess();

  const pick = await dialog.showOpenDialog({
    title: "Restore Modulus data from a backup",
    defaultPath: settings.get().backupCopyDir,
    filters: [{ name: "SQL Server backup", extensions: ["bak"] }],
    properties: ["openFile"],
  });
  if (pick.canceled || !pick.filePaths[0]) return;
  const file = pick.filePaths[0];
  if (await isRemoteBackup(file)) {
    await message("warning", "Restore backup", messages.desktopBackup.restoreFromNetwork, file);
    return;
  }
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "Restore backup",
    message: "Replace ALL current data with this backup?",
    detail:
      `${file}\n\nA safety backup of the current data is taken first. ` +
      `The app will be unavailable for a moment.\n\n${messages.desktopBackup.restoreMayAsk}`,
    buttons: ["Restore", "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;

  const cfg = config;
  const srv = server;
  let filesNote: string | undefined;
  let safetyBackup: string | undefined;
  let mustClose = false;
  const stage = async () => {
    const done = showWorking(messages.desktopBackup.restoreCopying);
    try {
      return await stageBackup(file, {
        backupDir: cfg.backupDir,
        log,
        elevate: elevatedStaging({
          scriptPath: paths.stageRestoreScript,
          beta: APP_BETA,
          packaged: app.isPackaged,
          log,
        }),
      });
    } finally {
      done();
    }
  };
  const task = backups.run(() =>
    // Staged first, so that a refused approval leaves the app and its data exactly as they were.
    withStagedBackup(stage, async (staged) => {
      safetyBackup = (await backupAndRecord("pre-restore", cfg)).file;
      await srv.stopAndWait();
      let schemaCurrent = false;
      try {
        await restoreDatabase(file, {
          target: cfg.sql,
          backupDir: cfg.backupDir,
          dbDir: paths.dbDir,
          webLogin: cfg.sqlWeb?.user,
          staged,
          log,
        });
        // An older backup may predate the current schema: upgrade it.
        await applyDatabaseSchema({
          target: cfg.sql,
          dbDir: paths.dbDir,
          log,
          forceReapplyProcs: true,
          verifyIntegrity: async () => {
            await verifyResourceIntegrity();
          },
          stamp: schemaStampId(app.getVersion()),
        });
        schemaCurrent = true;
        filesNote = [await restoreAttachmentFiles(cfg, file), await missingAttachmentsNote(cfg)]
          .filter(Boolean)
          .join("\n\n");
        const created = await ensureAdminAccount(cfg.sql, await loadArgon2(), log);
        if (created) {
          await showNewAdminPassword(
            created.password,
            created.replaced ? messages.desktopAdmin.replaced : messages.desktopAdmin.restored,
          );
        }
      } catch (err) {
        mustClose = !(await canServeAfterFailedRestore(err, {
          target: cfg.sql,
          dbDir: paths.dbDir,
          webLogin: cfg.sqlWeb?.user,
          log,
        }));
        // Start-up finishes the database, but it does not know which backup the files came from.
        if (mustClose) filesNote = await restoreAttachmentFiles(cfg, file);
        throw err;
      } finally {
        // Before the server starts, which is told whether this installation is kept.
        await licenceSetup
          ?.restored(schemaCurrent)
          .catch((err) =>
            log.warn(`[restore] licence after restore failed: ${describeError(err)}`),
          );
        // Its syncs would take the restored to-dos for edits made in the calendar.
        if (!mustClose) {
          try {
            const url = await srv.start();
            reloadAllAppWindows(url);
          } catch (startErr) {
            log.error("[restore] server restart after restore failed", startErr);
          }
        }
      }
    }),
  );
  try {
    await task;
    await recordDesktopRestoreAudit(cfg.sql, "succeeded", undefined, verified.userId).catch(
      () => undefined,
    );
    await message("info", "Restore complete", "Your data was restored from the backup.", filesNote);
  } catch (err) {
    await recordDesktopRestoreAudit(
      cfg.sql,
      "failed",
      redactUserPaths(errorMessage(err)),
      verified.userId,
    ).catch(() => undefined);
    log.error("[restore] failed", err);
    const copy = messages.desktopBackup;
    await messageAbout(
      safetyBackup,
      "error",
      mustClose ? copy.unfinishedTitle : "Restore failed",
      mustClose ? copy.restoreUnfinished : "The restore did not complete.",
      [
        !(err instanceof UnfinishedRestoreError) && errorMessage(err),
        safetyBackup && `A safety backup of the previous data is here:\n${safetyBackup}`,
        filesNote,
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
    if (mustClose) {
      quitting = true;
      app.quit();
    }
  }
}

/**
 * Completes a restore that stopped before the calendar links were marked. False when the person
 * closes instead: the app never opens on unmarked links.
 */
async function finishRestoreBeforeOpening(cfg: MachineConfig): Promise<boolean> {
  for (;;) {
    try {
      await finishInterruptedRestore({
        target: cfg.sql,
        dbDir: paths.dbDir,
        webLogin: cfg.sqlWeb?.user,
        log,
      });
      return true;
    } catch (err) {
      if (!(err instanceof UnfinishedRestoreError)) throw err;
    }
    const choice = await askAboutUnfinishedRestore(cfg);
    if (choice === "close") return false;
    showSplash();
    if (choice === "retry") continue;
    try {
      if ((await repairWithApproval()) === 0) {
        relaunchAndExit();
        return false;
      }
      log.warn("[restore] the repair did not complete");
    } catch (err) {
      log.warn(`[restore] the repair did not complete: ${describeError(err)}`);
    }
  }
}

async function askAboutUnfinishedRestore(
  cfg: MachineConfig,
): Promise<"retry" | "repair" | "close"> {
  const copy = messages.desktopBackup;
  const safety = await latestBackup(cfg.backupDir, cfg.sql.database, "pre-restore");
  const detail = [
    copy.unfinishedSteps,
    safety && `${copy.unfinishedSafetyCopy}\n${safety.file}`,
    `${copy.unfinishedSendLog}\n${log.file}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  hideSplash();
  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: "error",
      title: copy.unfinishedTitle,
      message: copy.unfinished,
      detail,
      buttons: [copy.tryAgain, messages.desktopDatabase.repair, copy.openFolder, copy.quit],
      defaultId: 0,
      cancelId: 3,
      noLink: true,
    });
    if (response !== 2) return response === 0 ? "retry" : response === 1 ? "repair" : "close";
    await shell.openPath(cfg.backupDir);
  }
}

/**
 * Attachments are not in the .bak (ADR-0026 §9): copy back the files kept next
 * to the backup copies. Never fails the restore; returns a line for the user.
 */
async function restoreAttachmentFiles(cfg: MachineConfig, bakFile: string): Promise<string> {
  const sources = restoreSources(bakFile, settings.get().backupCopyDir);
  if (!cfg.uploadsDir) {
    return `Attachments are off on this PC, so no files were copied back. Any copies stay in ${sources.join(" and ")}.`;
  }
  try {
    const { copied, damaged } = await restoreUploads(sources, cfg.uploadsDir);
    log.info(`[restore] ${copied} attachment file(s) copied back from ${sources.join(", ")}`);
    if (damaged.length > 0) {
      log.warn(`[restore] damaged in every source: ${damaged.join(", ")}`);
      return (
        `${copied} attachment file(s) copied back. ${damaged.length} file(s) are damaged ` +
        `in every backup copy and could not be restored.`
      );
    }
    return copied > 0 ? `${copied} attachment file(s) copied back.` : "";
  } catch (err) {
    log.error("[restore] attachment files", err);
    return (
      `Attachment files could not all be copied back: ${errorMessage(err)}\n\n` +
      `Copy ${sources[0]} into ${cfg.uploadsDir} (keep the folders inside).`
    );
  }
}

/** What the restored records still lack, whichever folders the copy found or did not find. */
async function missingAttachmentsNote(cfg: MachineConfig): Promise<string> {
  const copy = messages.desktopBackup;
  try {
    const missing = await countMissingAttachments(cfg.sql, cfg.uploadsDir);
    if (missing === 0) return copy.attachmentsAllHere;
    log.warn(`[restore] ${missing} attachment record(s) have no file on this PC`);
    return copy.attachmentsMissing(missing);
  } catch (err) {
    log.error("[restore] the attachment files could not be checked", err);
    return copy.attachmentsUnchecked;
  }
}

// ---------------------------------------------------------------------------
// Database schema (ADR-0082)

/**
 * Start-up reads the schema version and nothing else. A database that is
 * behind this build is left exactly as it is and the user is asked first:
 * applying migrations is a deploy step, and an upgrade nobody asked for that
 * stops half-way is the one thing a client PC cannot put right on its own.
 *
 * Returns false when the app must not open this database.
 */
async function ensureSchemaDeployed(cfg: MachineConfig): Promise<boolean> {
  const state = await readSchemaState(cfg.sql, app.getVersion());
  log.info(`[startup] database ${describeSchemaState(state)}`);
  if (state.kind === "current") return true;
  // Not a schema question: the engine itself is unwell, which start-up already
  // knows how to report and offer a repair for.
  if (state.kind === "unreachable") throw state.error;

  const firstTime = state.kind === "absent";
  hideSplash();
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: firstTime ? "Modulus needs to finish setting up" : "Modulus needs to update your data",
    message: firstTime
      ? "Modulus needs to finish setting up before it can open."
      : "Modulus needs to update your data before it can open.",
    detail:
      (firstTime
        ? "This happens once, and usually takes a few minutes."
        : "This happens once after the app is updated, and usually takes a minute or two. " +
          "A copy of your data is saved first.") +
      " Keep the PC on, with its lid open, until it finishes." +
      "\n\nYou can also do this by running the Modulus installer again.",
    buttons: [firstTime ? "Set up now" : "Update now", "Close Modulus"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) {
    log.info("[startup] the user chose not to update the database now");
    return false;
  }

  showSplash();
  setSplashStatus(firstTime ? "Setting up your data…" : "Updating your data…");
  const code = await deployThroughSleep();
  if (code === DEPLOY_OK && (await readSchemaState(cfg.sql, app.getVersion())).kind === "current") {
    return true;
  }
  log.error(`[startup] the database update ended with code ${code}`);
  hideSplash();
  await messageAbout(
    log.file,
    "error",
    firstTime ? "Modulus could not finish setting up" : "Your data could not be updated",
    firstTime
      ? "Modulus could not finish setting up, and part of the setup may already have been made."
      : "Modulus could not finish updating your data, and part of the update may already have been made.",
    "Modulus cannot open until this is finished. Please run the Modulus installer again. " +
      `If it still fails, send this file for help:\n${log.file}`,
  );
  return false;
}

/**
 * Runs the deploy step, and runs it once more if the PC slept while it ran: a sleep breaks its
 * connection to the database part-way through. Each migration runs in a transaction and is
 * recorded once applied (db-apply.ts), so the second run picks up where the first stopped.
 */
async function deployThroughSleep(): Promise<number> {
  let slept = false;
  const onSuspend = () => {
    slept = true;
  };
  powerMonitor.on("suspend", onSuspend);
  try {
    const code = await whileAwake(runDeployProcess);
    if (code === DEPLOY_OK || !slept) return code;
    log.warn(`[startup] the PC slept during the database update (code ${code}); running it again`);
    setSplashStatus("The PC went to sleep. Picking up where it stopped…");
    return await whileAwake(runDeployProcess);
  } finally {
    powerMonitor.off("suspend", onSuspend);
  }
}

/**
 * The deploy step as its own process: the installer and this repair run the
 * very same code, and a failure in it cannot take the app down with it.
 */
function runDeployProcess(): Promise<number> {
  const args = app.isPackaged ? [APPLY_DATABASE_FLAG] : [app.getAppPath(), APPLY_DATABASE_FLAG];
  return new Promise((resolve) => {
    let settled = false;
    const done = (code: number) => {
      if (!settled) {
        settled = true;
        resolve(code);
      }
    };
    const child = spawn(process.execPath, args, { windowsHide: true, stdio: "ignore" });
    child.on("error", (err) => {
      log.error("[startup] the database update could not be started", err);
      done(DEPLOY_FAILED);
    });
    child.on("exit", (code) => done(code ?? DEPLOY_FAILED));
  });
}

/** `Modulus.exe --apply-database`: the deploy step itself. No window, no server. */
async function applyDatabaseAndExit(): Promise<void> {
  let code = DEPLOY_FAILED;
  try {
    code = await runDatabaseDeploy({
      appVersion: app.getVersion(),
      dbDir: paths.dbDir,
      log,
      readConfig: async () =>
        readMachineConfig(machineConfigPath(app.isPackaged), { packaged: app.isPackaged }),
      startService: (instanceName) => startService(instanceName, log),
      waitForEngine: async (target) => {
        try {
          await waitForSql(target, 120_000);
          return true;
        } catch (err) {
          log.warn(`[deploy] ${errorMessage(err)}`);
          return false;
        }
      },
      backup: (cfg) => backupAndRecord("pre-upgrade", cfg).then(() => undefined),
      apply: applyDatabaseSchema,
      verifyIntegrity: async () => {
        await verifyResourceIntegrity();
      },
    });
    if (code === DEPLOY_NOT_PROVISIONED) {
      log.info("[deploy] nothing to do yet; the app will offer to finish this when it is opened");
    }
  } catch (err) {
    // This process has no window, so without an exit the installer waits for ever.
    log.error("[deploy] failed before it could run", err);
  }
  app.exit(code);
}

// ---------------------------------------------------------------------------

async function bootstrap(): Promise<void> {
  log.info(`=== Modulus ${app.getVersion()} starting (packaged=${app.isPackaged}) ===`);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) =>
    callback(server !== null && allowPermission(permission, details.requestingUrl, server.url)),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (e) => e.preventDefault());
  });
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["http://127.0.0.1/*"] },
    (details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      for (const key of Object.keys(requestHeaders)) {
        if (key.toLowerCase() === DESKTOP_TOKEN_HEADER) delete requestHeaders[key];
      }
      try {
        if (server && new URL(details.url).origin === new URL(server.url).origin) {
          requestHeaders["X-Modulus-Desktop-Token"] = desktopToken;
        }
      } catch {
        /* invalid URL: send without desktop token */
      }
      callback({ requestHeaders });
    },
  );
  session.defaultSession.setSpellCheckerEnabled(settings.get().checkSpelling);
  const spelling = spellingLanguage(
    writtenEnglish(app.getPreferredSystemLanguages()),
    session.defaultSession.availableSpellCheckerLanguages,
  );
  if (spelling) session.defaultSession.setSpellCheckerLanguages([spelling]);
  watchDownloads();
  splash = createSplash();

  try {
    config = await offerSqlWebSetup(
      await offerAttachmentsSetup(await offerConfigSecuring(await ensureDatabaseEngine())),
    );
    const cfg = config;
    settings.setDataRoot(path.dirname(cfg.backupDir));
    const sweepToken = cfg.uploadsDir ? crypto.randomBytes(32).toString("hex") : undefined;

    setSplashStatus("Checking Modulus's files…");
    await verifyResourceIntegrity();
    setSplashStatus("Checking the database…");
    if (!(await finishRestoreBeforeOpening(cfg))) {
      quitting = true;
      app.quit();
      return;
    }
    // Before the schema check, which may take a backup this login cannot verify.
    await offerBackupPermission(cfg);
    if (!(await ensureSchemaDeployed(cfg))) {
      quitting = true;
      app.quit();
      return;
    }

    const newAdmin = await ensureAdminAccount(cfg.sql, await loadArgon2(), log);

    setSplashStatus("Starting Modulus…");
    const licence = await startLicence({
      target: cfg.sql,
      userData: app.getPath("userData"),
      appPath: app.getAppPath(),
      log,
      onStatus: onLicenceStatus,
      onRechecked: refreshLicenceViews,
    });
    licenceSetup = licence;
    if (licence.manager) {
      registerLicenceIpc({
        handle: (channel, handler) => ipcMain.handle(channel, handler),
        manager: licence.manager,
        isLicenceWindow: (sender) => licenceWindow !== null && sender === licenceWindow.webContents,
        notice: internetNotice(settings),
        appVersion: app.getVersion(),
        logError: (text, err) => log.error(`[licence] ${text}`, err),
        onChanged: licence.changed,
        onRechecked: licence.rechecked,
        openBuyPage: licence.buyUrl ? async () => openExternally(licence.buyUrl!) : undefined,
      });
    } else if (licence.problem) {
      registerLicenceProblemIpc({
        handle: (channel, handler) => ipcMain.handle(channel, handler),
        problem: licence.problem,
        isLicenceWindow: (sender) => licenceWindow !== null && sender === licenceWindow.webContents,
        appVersion: app.getVersion(),
      });
      // Opens the window over the app, so that paused changes are explained.
      onLicenceStatus("unlicensed");
    }
    const calendarPort = await pickCalendarPort();
    calendarSignInPort = calendarPort;
    calendarSignIn?.close();
    calendarSignIn = listenForCalendarSignIn(calendarPort);
    calendarFeed?.close();
    calendarFeed = await startCalendarFeed({
      desktopToken,
      serverUrl: () => server?.runningUrl ?? null,
      onError: (err) => log.warn(`[calendar-feed] links are off: ${describeError(err)}`),
    });
    server = new NextServer({
      standaloneDir: paths.standaloneDir,
      db: cfg.sqlWeb ?? cfg.sql,
      authSecret: cfg.authSecret,
      uploadsDir: cfg.uploadsDir,
      backupStatusFiles: getBackupStatusFiles(cfg),
      licence: licence.server,
      desktopToken,
      sweepToken,
      calendar: {
        tokenKey: loadCalendarTokenKey(
          path.join(app.getPath("userData"), "calendar-key.bin"),
          safeStorage,
        ),
        loopbackPort: calendarPort,
        feedPort: calendarFeed?.port,
        ...CALENDAR_CLIENTS,
      },
      verifyIntegrity: async () => {
        await verifyResourceIntegrity();
      },
      log,
      onRestarted: (url) => reloadAllAppWindows(url),
      onSlowStart: () =>
        setSplashStatus(
          "Still starting… Right after the computer starts, this can take a few minutes.",
        ),
      onFatal: (msg) => {
        void messageAbout(
          log.file,
          "error",
          "Modulus stopped",
          msg,
          `Please restart the app.\nLog: ${redactUserPaths(log.file)}`,
        ).finally(() => {
          quitting = true;
          app.quit();
        });
      },
    });
    const url = await server.start();

    if (newAdmin) {
      hideSplash();
      await showNewAdminPassword(
        newAdmin.password,
        newAdmin.replaced ? messages.desktopAdmin.replaced : messages.desktopAdmin.welcome,
      );
    }

    await endRun(session.defaultSession.cookies, url);
    mainWindow = createMainWindow(url);
    initTray(
      paths.icon,
      {
        open: showMain,
        backupNow: () => void backupNowAction(),
        openBackupsFolder: () => void openBackupsFolderAction(),
        chooseBackupCopyFolder: () => void chooseBackupCopyFolder(),
        restore: () => void restoreAction(),
        openLogs: () => void shell.openPath(path.dirname(log.file)),
        quit: () => app.quit(),
        ...(cfg.uploadsDir ? {} : { setUpAttachments: () => void setUpAttachmentsAction() }),
        ...(licence.manager || licence.problem
          ? { licence: () => openLicenceWindow(), feedback: () => openLicenceWindow("feedback") }
          : {}),
      },
      app.getVersion(),
    );
    void explainRefusedCopyFolder().catch((err) => log.error("[backup] refused copy folder", err));
    // "Send feedback…" needs a licence, which a kept installation may not have.
    if (licence.manager?.kept) setTrayLicensed(licence.manager.licence() !== null);
    if (licencePrompt === "due") openDueLicencePrompt();
    else licencePrompt = "live";
    mainWindow.on("show", openDueLicencePrompt);
    mainWindow.on("restore", openDueLicencePrompt);
    const updater = setupAutoUpdater(log, settings, {
      getWindow: () => mainWindow,
      showWindow: showMain,
      prepareToQuit: async () => {
        quitting = true;
        // Never cut a backup/restore off half-way for an update.
        await backups.current();
      },
      cancelQuit: () => {
        quitting = false;
      },
      onReadyChanged: setTrayUpdateReady,
      notify: showTrayNotice,
      licence: () => licenceSetup?.manager?.updateLicence() ?? null,
    });
    if (updater) {
      setTrayUpdateActions({
        checkForUpdates: () => void updater.checkNow(),
        installUpdate: () => void updater.installNow(),
      });
    }

    setTimeout(() => void checkBackups(), 30_000);
    setInterval(() => void checkBackups(), BACKUP_CHECK_MS);

    if (sweepToken && server) {
      const triggerIdleSweep = async () => {
        if (quitting || backups.current() || !server) return;
        try {
          await fetch(`${server.url}/api/internal/files/sweep?source=desktop`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${sweepToken}`,
              [DESKTOP_TOKEN_HEADER]: server.desktopToken,
            },
          });
        } catch (err) {
          log.warn(`[files-sweep] desktop idle sweep request failed: ${describeError(err)}`);
        }
      };
      setTimeout(() => void triggerIdleSweep(), IDLE_SWEEP_DELAY_MS);
      setInterval(() => void triggerIdleSweep(), IDLE_SWEEP_INTERVAL_MS);
    }

    const watchdog = createDbWatchdog({
      reachable: () => servesRequests(cfg.sql),
      ensureReady: () => databaseRecovery?.ensureReady() ?? Promise.resolve(false),
      onRecovered: () =>
        showTrayNotice(messages.desktopDatabase.restored, messages.desktopDatabase.continue),
      attended,
      onDown: async () => {
        repairOffered = false;
        await ensureRuntimeDatabase();
        return repairOffered;
      },
      log,
    });
    // Not during a backup or restore: a restore takes the database offline on purpose.
    let lastCheck = 0;
    const checkDatabase = () => {
      if (backups.current()) return;
      lastCheck = Date.now();
      void watchdog.check();
    };
    // Each check now costs the engine a request, so returning to the window repeatedly
    // must not become a load of its own.
    const checkDatabaseOnFocus = () => {
      if (Date.now() - lastCheck >= DB_CHECK_MS) checkDatabase();
    };
    setInterval(checkDatabase, DB_CHECK_MS);
    powerMonitor.on("resume", checkDatabase);
    mainWindow.on("focus", checkDatabaseOnFocus);
  } catch (err) {
    log.error("[startup] failed", err);
    closeSplash();
    const { response } = await dialog.showMessageBox({
      type: "error",
      title: "Modulus could not start",
      message: "Modulus could not start.",
      detail: `${errorMessage(err)}\n\nLog file: ${log.file}`,
      buttons: ["Open log folder", "Close"],
      defaultId: 1,
    });
    if (response === 0) await shell.openPath(path.dirname(log.file));
    quitting = true;
    app.quit();
  }
}

if (wantsDatabaseDeploy(process.argv)) {
  // No window, no single-instance lock: this process exists to apply the
  // schema and leave.
  app.whenReady().then(applyDatabaseAndExit);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMain);
  app.on("window-all-closed", () => {
    /* keep running in the tray */
  });
  app.on("before-quit", (e) => {
    quitting = true;
    // Never cut a backup/restore off half-way.
    const running = backups.current();
    if (running) {
      e.preventDefault();
      log.info("[quit] waiting for backup/restore to finish");
      void running.then(() => app.quit());
    }
  });
  app.on("will-quit", () => {
    grammar.stop();
    server?.stop();
    licenceSetup?.stop();
    destroyTray();
    log.info("=== quit ===");
  });
  ipcMain.handle(PRINT_PREVIEW_CHANNEL, (event, ...args) => {
    if (!mainFrameFromApp(event, server?.url) || args.length !== 0)
      throw new Error("Print preview is only for the app's own pages.");
    return showPrintPreview(event.sender);
  });
  registerDatabaseIpc({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    serverUrl: () => server?.url,
    ensureReady: ensureRuntimeDatabase,
    log,
  });
  registerAdminRecoveryIpc({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    serverUrl: () => server?.url,
    recover: recoverAdminPasswordAction,
    log,
  });
  registerLicenceAppIpc({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    serverUrl: () => server?.url,
    manager: () => licenceSetup?.manager ?? null,
    problem: () => licenceSetup?.problem ?? null,
    appVersion: () => app.getVersion(),
    openWindow: () => openLicenceWindow(),
  });
  registerLocalPathIpc({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    serverUrl: () => server?.url,
    log,
    isRemoteDrive: isRemoteDriveWin32,
    hasRemoteReparseTarget: hasRemoteReparseTargetFs,
    kindOf: (target) =>
      fs.promises.stat(target).then(
        (info) => (info.isDirectory() ? "folder" : info.isFile() ? "file" : null),
        () => null,
      ),
    lstatKind: lstatKindFs,
    realPath: boundedRealPath,
    openPath: (target) => shell.openPath(target),
  });
  registerPickLocalPathIpc({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    serverUrl: () => server?.url,
    log,
    isRemoteDrive: isRemoteDriveWin32,
    hasRemoteReparseTarget: hasRemoteReparseTargetFs,
    realPath: boundedRealPath,
    choose: async (kind) => {
      const options: Electron.OpenDialogOptions =
        kind === "folder"
          ? { title: "Choose a folder to link to", properties: ["openDirectory"] }
          : { title: "Choose a file to link to", properties: ["openFile"] };
      const picked = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return picked.canceled ? null : (picked.filePaths[0] ?? null);
    },
  });
  registerBundledPageScheme(protocol);
  app.whenReady().then(() => {
    serveBundledPages(protocol, paths.bundleDir, (file) => fs.promises.readFile(file));
    return bootstrap();
  });
}
