import { contextBridge, ipcRenderer } from "electron";
import {
  ADMIN_RECOVERY_CHANNEL,
  CROSS_LINK_COMPLETE_CHANNEL,
  CROSS_LINK_START_CHANNEL,
  DATABASE_READY_CHANNEL,
  LICENCE_APP_CHANNELS,
  OPEN_LOCAL_PATH_CHANNEL,
  PICK_LOCAL_PATH_CHANNEL,
  PAGE_NOTE_OPEN_CHANNEL,
  PRINT_PREVIEW_CHANNEL,
  SAVE_WORK_CHANNEL,
} from "./ipc-channels";
import type { LicenceSummary } from "./licence/licence-text";
import type { LocalTargetKind, OpenLocalPathResult, PickLocalPathResult } from "./local-path";

function subscribe(channel: string, listener: () => void): () => void {
  const handler = () => listener();
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("desktop", {
  printPreview: (): Promise<void> => ipcRenderer.invoke(PRINT_PREVIEW_CHANNEL),
  onSaveWork: (listener: () => void): (() => void) => subscribe(SAVE_WORK_CHANNEL, listener),
  onAddPageNote: (listener: () => void): (() => void) =>
    subscribe(PAGE_NOTE_OPEN_CHANNEL, listener),
  onAddCrossLink: (listener: () => void): (() => void) =>
    subscribe(CROSS_LINK_START_CHANNEL, listener),
  onCompleteCrossLink: (listener: () => void): (() => void) =>
    subscribe(CROSS_LINK_COMPLETE_CHANNEL, listener),
  ensureDatabase: (): Promise<boolean> => ipcRenderer.invoke(DATABASE_READY_CHANNEL),
  recoverAdminPassword: (): Promise<void> => ipcRenderer.invoke(ADMIN_RECOVERY_CHANNEL),
  openLocalPath: (folder: string): Promise<OpenLocalPathResult> =>
    ipcRenderer.invoke(OPEN_LOCAL_PATH_CHANNEL, folder),
  pickLocalPath: (kind: LocalTargetKind): Promise<PickLocalPathResult> =>
    ipcRenderer.invoke(PICK_LOCAL_PATH_CHANNEL, kind),
  licenceSummary: (): Promise<LicenceSummary | null> =>
    ipcRenderer.invoke(LICENCE_APP_CHANNELS.summary),
  openLicence: (): Promise<void> => ipcRenderer.invoke(LICENCE_APP_CHANNELS.open),
  onLicenceChanged: (listener: () => void): (() => void) =>
    subscribe(LICENCE_APP_CHANNELS.changed, listener),
});
