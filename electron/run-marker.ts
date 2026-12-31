/**
 * The menu markers start over when the app is closed. Closing to the tray keeps the process and
 * its cookies, so the cookie that names the run is removed here. Must match RUN_COOKIE in
 * src/components/shell/section-markers.ts.
 */
export const RUN_COOKIE = "pm-run";

interface AppWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
}

interface CookieJar {
  remove(url: string, name: string): Promise<void>;
}

/** No window is on screen or on the taskbar. */
export function nothingOpen(windows: Iterable<AppWindow>): boolean {
  for (const win of windows) {
    if (!win.isDestroyed() && (win.isVisible() || win.isMinimized())) return false;
  }
  return true;
}

export async function endRun(jar: CookieJar, url: string | undefined): Promise<void> {
  if (!url) return;
  await jar.remove(url, RUN_COOKIE).catch(() => undefined);
}
