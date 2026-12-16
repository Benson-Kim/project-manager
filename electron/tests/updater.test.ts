import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  class SimpleEmitter {
    private listeners = new Map<string, Listener[]>();
    on(event: string, fn: Listener) {
      const list = this.listeners.get(event) ?? [];
      list.push(fn);
      this.listeners.set(event, list);
      return this;
    }
    once(event: string, fn: Listener) {
      const wrapper: Listener = (...args) => {
        this.removeListener(event, wrapper);
        fn(...args);
      };
      return this.on(event, wrapper);
    }
    removeListener(event: string, fn: Listener) {
      const list = this.listeners.get(event);
      if (list) {
        this.listeners.set(
          event,
          list.filter((item) => item !== fn),
        );
      }
      return this;
    }
    off(event: string, fn: Listener) {
      return this.removeListener(event, fn);
    }
    emit(event: string, ...args: unknown[]) {
      for (const fn of [...(this.listeners.get(event) ?? [])]) fn(...args);
      return true;
    }
    removeAllListeners(event?: string) {
      if (event) this.listeners.delete(event);
      else this.listeners.clear();
      return this;
    }
  }
  const appEmitter = new SimpleEmitter();
  const autoUpdater = Object.assign(new SimpleEmitter(), {
    logger: null as unknown,
    autoDownload: true,
    autoInstallOnAppQuit: true,
    disableWebInstaller: false,
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(async () => ({
      isUpdateAvailable: true,
      updateInfo: {
        version: "1.0.2",
        releaseDate: "2026-10-01T00:00:00Z",
        files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "abc" }],
      },
    })),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn(),
    verifyUpdateCodeSignature: vi.fn(),
    verifySignature: vi.fn(),
    downloadedUpdateHelper: { file: "C:\\tmp\\Modulus-Setup-1.0.2.exe" },
  });
  return {
    appEmitter,
    autoUpdater,
    isPackaged: true,
    version: "1.0.1",
    bakedConfig: {
      disabled: false,
      feed: { provider: "github", owner: "Benson-Kim", repo: "project-manager" },
      publisherNames: ["CN=Elian Digital Solutions Ltd, O=Elian Digital Solutions Ltd, C=GB"],
      unverified: false,
    } as {
      disabled: boolean;
      feed: Record<string, unknown> | null;
      publisherNames: string[];
      unverified: boolean;
    } | null,
    verifyResult: null as string | null,
    showMessageBox: vi.fn(async () => ({ response: 0 })),
  };
});

vi.mock("electron", () => ({
  app: Object.assign(state.appEmitter, {
    isPackaged: true,
    getVersion: () => state.version,
  }),
  BrowserWindow: class {},
  dialog: { showMessageBox: state.showMessageBox },
  Notification: class {
    static isSupported = () => false;
    on() {}
    show() {}
    close() {}
  },
}));

vi.mock("../paths", () => ({
  paths: { icon: "icon.ico" },
}));

vi.mock("../integrity", () => ({
  readBakedUpdateConfig: () => {
    if (state.bakedConfig === null) throw new Error("missing baked config");
    return state.bakedConfig;
  },
}));

vi.mock("../update-verify", () => ({
  verifyInstallerIntegrity: vi.fn(async () => state.verifyResult),
}));

import { app } from "electron";
import { verifyInstallerIntegrity } from "../update-verify";
import { setupAutoUpdater } from "../updater";

const log = {
  file: "test.log",
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const settingsData: {
  updateInstalling?: string;
  backupCopyDir: string;
  trayHintShown: boolean;
  attachmentsSetupOffered: boolean;
  checkSpelling: boolean;
  backupCopyEnabled: boolean;
} = {
  backupCopyDir: "C:\\Backups",
  backupCopyEnabled: false,
  trayHintShown: true,
  attachmentsSetupOffered: true,
  checkSpelling: true,
};

const settings = {
  get: () => ({ ...settingsData }) as never,
  set: (patch: Partial<typeof settingsData>) => Object.assign(settingsData, patch),
};

const hooks = {
  getWindow: () => null,
  showWindow: vi.fn(),
  prepareToQuit: vi.fn(async () => undefined),
  cancelQuit: vi.fn(),
  onReadyChanged: vi.fn(),
  notify: vi.fn(),
  licence: () => null,
};

describe("setupAutoUpdater (fail-closed baked feed & pre-install TOCTOU check)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.appEmitter.removeAllListeners();
    state.autoUpdater.removeAllListeners();
    (app as { isPackaged: boolean }).isPackaged = true;
    state.version = "1.0.1";
    state.verifyResult = null;
    state.bakedConfig = {
      disabled: false,
      feed: { provider: "github", owner: "Benson-Kim", repo: "project-manager" },
      publisherNames: ["CN=Elian Digital Solutions Ltd, O=Elian Digital Solutions Ltd, C=GB"],
      unverified: false,
    };
  });

  it("disables updates cleanly when baked config is missing or has empty publisherNames", () => {
    state.bakedConfig = null;
    expect(
      setupAutoUpdater(log, settings, hooks, { autoUpdater: state.autoUpdater as never }),
    ).toBeNull();

    state.bakedConfig = {
      disabled: false,
      feed: { provider: "github", owner: "Benson-Kim", repo: "project-manager" },
      publisherNames: [],
      unverified: false,
    };
    expect(
      setupAutoUpdater(log, settings, hooks, { autoUpdater: state.autoUpdater as never }),
    ).toBeNull();
  });

  it("keeps updating an unsigned build, asking the feed for no publisher subject", () => {
    state.bakedConfig = {
      disabled: false,
      feed: { provider: "github", owner: "Benson-Kim", repo: "project-manager" },
      publisherNames: [],
      unverified: true,
    };
    const updater = setupAutoUpdater(log, settings, hooks, {
      autoUpdater: state.autoUpdater as never,
    });
    expect(updater).not.toBeNull();
    expect(state.autoUpdater.setFeedURL).toHaveBeenCalledWith({
      provider: "github",
      owner: "Benson-Kim",
      repo: "project-manager",
    });
    const call = state.autoUpdater.setFeedURL.mock.calls[0][0] as Record<string, unknown>;
    expect("publisherName" in call).toBe(false);
  });

  // The mark that makes a release install itself comes from the same feed as the installer,
  // so a build with no signature to check must never act on it by itself.
  it("only offers a required update on an unsigned build, never installs it by itself", () => {
    state.bakedConfig = {
      disabled: false,
      feed: { provider: "github", owner: "Benson-Kim", repo: "project-manager" },
      publisherNames: [],
      unverified: true,
    };
    setupAutoUpdater(log, settings, hooks, { autoUpdater: state.autoUpdater as never });
    state.autoUpdater.autoInstallOnAppQuit = false;
    state.autoUpdater.emit("update-downloaded", {
      version: "1.0.2",
      releaseDate: "2026-10-01T00:00:00Z",
      minimumVersion: "1.0.2",
      downloadedFile: "C:\\tmp\\Modulus-Setup-1.0.2.exe",
      files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "abc" }],
    });
    expect(state.autoUpdater.autoInstallOnAppQuit).toBe(false);
    expect(state.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(hooks.prepareToQuit).not.toHaveBeenCalled();
  });

  it("keeps autoInstallOnAppQuit false on a required update and routes quit installs through verified install()", async () => {
    setupAutoUpdater(log, settings, hooks, { autoUpdater: state.autoUpdater as never });
    state.autoUpdater.autoInstallOnAppQuit = false;
    state.autoUpdater.emit("update-downloaded", {
      version: "1.0.2",
      releaseDate: "2026-10-01T00:00:00Z",
      minimumVersion: "1.0.2",
      downloadedFile: "C:\\tmp\\Modulus-Setup-1.0.2.exe",
      files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "abc" }],
    });
    expect(state.autoUpdater.autoInstallOnAppQuit).toBe(false);

    const preventDefault = vi.fn();
    state.appEmitter.emit("before-quit", { preventDefault });
    await vi.waitFor(() => {
      expect(state.autoUpdater.quitAndInstall).toHaveBeenCalledOnce();
    });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(hooks.prepareToQuit).toHaveBeenCalledOnce();
    expect(verifyInstallerIntegrity).toHaveBeenCalledOnce();
  });

  it("aborts a required before-quit install if integrity verification fails without flipping autoInstallOnAppQuit", async () => {
    setupAutoUpdater(log, settings, hooks, { autoUpdater: state.autoUpdater as never });
    state.autoUpdater.emit("update-downloaded", {
      version: "1.0.2",
      releaseDate: "2026-10-01T00:00:00Z",
      minimumVersion: "1.0.2",
      downloadedFile: "C:\\tmp\\Modulus-Setup-1.0.2.exe",
      files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "expected-sha512" }],
    });
    expect(state.autoUpdater.autoInstallOnAppQuit).toBe(false);

    state.verifyResult = "Installer signature check failed.";
    const preventDefault = vi.fn();
    state.appEmitter.emit("before-quit", { preventDefault });
    await vi.waitFor(() => {
      expect(hooks.cancelQuit).toHaveBeenCalledOnce();
    });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(verifyInstallerIntegrity).toHaveBeenCalledOnce();
    expect(state.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(state.autoUpdater.autoInstallOnAppQuit).toBe(false);
  });

  it("checks an unsigned build's download by its digest instead of a signature", async () => {
    state.bakedConfig = {
      disabled: false,
      feed: { provider: "github", owner: "Benson-Kim", repo: "project-manager" },
      publisherNames: [],
      unverified: true,
    };
    setupAutoUpdater(log, settings, hooks, { autoUpdater: state.autoUpdater as never });
    state.autoUpdater.emit("update-available", {
      version: "1.0.2",
      releaseDate: "2026-10-01T00:00:00Z",
      files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "abc" }],
    });
    await (
      state.autoUpdater as unknown as { verifySignature: (p: string) => Promise<string | null> }
    ).verifySignature("C:\\tmp\\Modulus-Setup-1.0.2.exe");
    expect(verifyInstallerIntegrity).toHaveBeenCalledWith(
      expect.objectContaining({
        publisherNames: [],
        allowUnsigned: true,
        expectedVersion: "1.0.2",
        expectedSha512: "abc",
      }),
    );
  });

  it("calls setFeedURL with baked feed + publishers and overrides verifySignature", async () => {
    const updater = setupAutoUpdater(log, settings, hooks, {
      autoUpdater: state.autoUpdater as never,
    });
    expect(updater).not.toBeNull();
    expect(state.autoUpdater.setFeedURL).toHaveBeenCalledWith({
      provider: "github",
      owner: "Benson-Kim",
      repo: "project-manager",
      publisherName: ["CN=Elian Digital Solutions Ltd, O=Elian Digital Solutions Ltd, C=GB"],
    });

    // Rejects downgrades advertised in update-available before downloading
    state.autoUpdater.emit("update-available", { version: "1.0.0" });
    expect(state.autoUpdater.downloadUpdate).not.toHaveBeenCalled();

    // Accepts upgrade, verifies signature through overridden verifier
    state.autoUpdater.emit("update-available", {
      version: "1.0.2",
      files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "expected-sha512" }],
    });
    expect(state.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
    await (
      state.autoUpdater as unknown as { verifySignature: (p: string) => Promise<string | null> }
    ).verifySignature("C:\\tmp\\Modulus-Setup-1.0.2.exe");
    expect(verifyInstallerIntegrity).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: "C:\\tmp\\Modulus-Setup-1.0.2.exe",
        expectedVersion: "1.0.2",
        currentVersion: "1.0.1",
        expectedSha512: "expected-sha512",
      }),
    );
  });

  it("re-verifies the downloaded installer immediately before quitAndInstall and aborts if tampered", async () => {
    const updater = setupAutoUpdater(log, settings, hooks, {
      autoUpdater: state.autoUpdater as never,
    })!;
    state.autoUpdater.emit("update-downloaded", {
      version: "1.0.2",
      releaseDate: "2026-10-01T00:00:00Z",
      downloadedFile: "C:\\tmp\\Modulus-Setup-1.0.2.exe",
      files: [{ url: "Modulus-Setup-1.0.2.exe", sha512: "expected-sha512" }],
    });

    // Simulate TOCTOU replacement in %TEMP% between download and clicking Install
    state.verifyResult = "Installer SHA-512 digest mismatch.";
    await updater.installNow();

    expect(hooks.prepareToQuit).toHaveBeenCalledOnce();
    expect(verifyInstallerIntegrity).toHaveBeenCalledOnce();
    expect(state.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(hooks.cancelQuit).toHaveBeenCalledOnce();
  });
});
