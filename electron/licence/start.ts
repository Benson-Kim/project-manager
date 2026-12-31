import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { app, BrowserWindow, powerMonitor, safeStorage } from "electron";
import type { DbTarget } from "../db";
import { describeError, type Logger } from "../log";
import { judgeKept, recordKeptUse, SqlKeptMark, type KeptMark } from "./kept";
import { LICENCE_BUILD, LICENCE_PUBLIC_KEYS, LICENCE_SERVICE_URL, type LicenceBuild } from "./keys";
import type { LicenceProblem } from "./licence-text";
import { machineHashFor } from "./machine-id";
import { LicenceManager } from "./manager";
import { licensingEnforced, type LicenceStatus } from "./policy";
import { LicenceServiceClient, resolveServiceUrl, serviceBase } from "./service-client";
import { SqlLicenceMirror, resolveDefaultUserKey } from "./sql-mirror";
import { startUsageMeter } from "./usage-meter";
import { SealedStateFile, thisHost, type StateStore } from "./state-file";

export interface ServerLicence {
  enforce: boolean;
  machineHash: string;
  publicKeys: string;
  markKey: string;
  userKey?: string;
  kept: boolean;
}

export interface LicenceSetup {
  manager: LicenceManager | null;
  server: ServerLicence;
  buyUrl: string | null;
  /** Why an enforcing build has no manager. */
  problem?: LicenceProblem;
  /** A licence was entered or checked in the Licence window. */
  changed: (status: LicenceStatus) => void;
  /** A check left the licence not working, and the person who asked for it has seen that. */
  rechecked: (status: LicenceStatus) => void;
  /** A restore has ended and the web server is about to start again. */
  restored: (upgraded: boolean) => Promise<void>;
  stop: () => void;
}

function readPackageJson(appPath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(appPath, "package.json"), "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** What the bundle was built as; package.json can add to it, never take away. */
function licenceBuild(appPath: string): LicenceBuild {
  const manifest = readPackageJson(appPath);
  const channel = (manifest as { channel?: unknown } | null)?.channel;
  return {
    enforce: LICENCE_BUILD.enforce || licensingEnforced(manifest),
    beta: LICENCE_BUILD.beta || channel === "beta",
  };
}

/** The answer where licensing could not start, so there is no manager to ask. */
async function keptWithoutManager(
  mark: KeptMark | null,
  store: Pick<StateStore, "read">,
  log: Logger,
): Promise<boolean> {
  if (!mark) return false;
  let sealed = false;
  try {
    sealed = store.read().keptUse?.host === thisHost();
  } catch (err) {
    log.warn(`licence: ${describeError(err)}`);
  }
  return (await judgeKept(mark, sealed, log)).kept;
}

const combine =
  (...stops: (() => void)[]) =>
  (): void =>
    stops.forEach((stop) => stop());

export async function startLicence(opts: {
  target: DbTarget;
  userData: string;
  appPath: string;
  log: Logger;
  onStatus?: (status: LicenceStatus) => void;
  onRechecked?: () => void;
}): Promise<LicenceSetup> {
  let last: LicenceStatus | null = null;
  // Told even when the status is the same: the licence behind it may be another one.
  const changed = (status: LicenceStatus) => {
    last = status;
    opts.log.info(`licence: ${status}`);
    opts.onStatus?.(status);
  };
  const notify = (status: LicenceStatus) => {
    if (status !== last) changed(status);
  };
  // Remembered, so that the next timed check does not remind of what was just seen.
  const rechecked = (status: LicenceStatus) => {
    last = status;
    opts.onRechecked?.();
  };
  const { enforce, beta } = licenceBuild(opts.appPath);
  const store = new SealedStateFile(path.join(opts.userData, "licence.bin"), safeStorage);
  const mark = beta ? null : new SqlKeptMark(opts.target);
  const publicKeys = JSON.stringify(LICENCE_PUBLIC_KEYS);
  const closed: LicenceSetup = {
    manager: null,
    server: {
      enforce,
      machineHash: "",
      publicKeys,
      markKey: randomBytes(32).toString("base64url"),
      kept: false,
    },
    buyUrl: null,
    changed,
    rechecked,
    restored: async () => undefined,
    stop: () => undefined,
  };
  if (!enforce) {
    const record = async () => {
      if (mark) await recordKeptUse(mark, store, opts.log);
    };
    await record();
    const restored = async (upgraded: boolean) => {
      if (upgraded) await record();
    };
    return { ...closed, restored };
  }
  // A kept installation is told of no problem: none of its changes are paused.
  const failed = async (problem: LicenceProblem): Promise<LicenceSetup> => {
    const server = { ...closed.server };
    const restored = async () => {
      server.kept = await keptWithoutManager(mark, store, opts.log);
    };
    await restored();
    return { ...closed, server, restored, ...(server.kept ? {} : { problem }) };
  };
  try {
    const machineHash = await machineHashFor(store);
    if (!machineHash) {
      opts.log.warn("licence: this computer's id could not be read");
      return failed("noMachine");
    }
    const userKey = await resolveDefaultUserKey();
    const base = serviceBase(resolveServiceUrl(LICENCE_SERVICE_URL, enforce));
    const manager = new LicenceManager({
      enforce,
      keys: LICENCE_PUBLIC_KEYS,
      machineHash,
      store,
      mirror: new SqlLicenceMirror(opts.target, machineHash, userKey),
      service: base ? new LicenceServiceClient(base) : null,
      kept: mark,
      log: opts.log,
    });
    const status = await manager.start().catch((err: unknown) => {
      opts.log.warn(`licence: start failed: ${describeError(err)}`);
      return manager.status();
    });
    notify(status);
    if (manager.licence()) {
      void manager
        .checkIn()
        .then(notify, (err: unknown) =>
          opts.log.warn(`licence: check-in failed: ${describeError(err)}`),
        );
    }
    const server: ServerLicence = {
      enforce,
      machineHash,
      publicKeys,
      markKey: manager.markKey,
      userKey,
      kept: manager.kept,
    };
    return {
      manager,
      server,
      restored: async (upgraded) => {
        await manager.afterRestore(upgraded, changed);
        server.kept = manager.kept;
      },
      buyUrl: base ? new URL("/buy", base).href : null,
      changed,
      rechecked,
      stop: combine(
        manager.schedule(notify),
        startUsageMeter({
          monotonic: () => performance.now(),
          focused: () => BrowserWindow.getFocusedWindow() !== null,
          idleSeconds: () => powerMonitor.getSystemIdleTime(),
          onFocusChange: (listener) => {
            const focus = () => listener(true);
            const blur = () => listener(false);
            app.on("browser-window-focus", focus);
            app.on("browser-window-blur", blur);
            return () => {
              app.off("browser-window-focus", focus);
              app.off("browser-window-blur", blur);
            };
          },
          record: (ms) => {
            manager.recordUse(ms);
            notify(manager.status());
          },
        }),
      ),
    };
  } catch (err) {
    opts.log.warn(`licence: ${describeError(err)}`);
    return failed("startFailed");
  }
}
