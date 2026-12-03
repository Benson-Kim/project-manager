import type { IpcMainInvokeEvent } from "electron";

export function mainFrameFromApp(
  event: IpcMainInvokeEvent,
  serverUrl: string | undefined,
): boolean {
  const frame = event.senderFrame;
  try {
    return Boolean(
      serverUrl &&
      frame &&
      frame === event.sender.mainFrame &&
      new URL(frame.url).origin === new URL(serverUrl).origin,
    );
  } catch {
    return false;
  }
}
