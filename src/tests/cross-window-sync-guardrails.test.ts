import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardrail: a save in one window shows in the app's other windows. The shell listens on the
 * channel, and the shared save paths post to it after every successful save.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const POSTERS = [
  "src/components/ui/form/use-sheet-form-actions.ts",
  "src/components/ui/data-view/datasheet.ts",
  "src/modules/todo-items/components/todo-item-sheet.tsx",
  "src/modules/todo-items/components/non-working-days-dialog.tsx",
  "src/modules/todo-items/components/todo-occurrence-dialog.tsx",
  "src/modules/todo-items/components/todo-recurrence-section.tsx",
  "src/modules/todo-items/components/todo-view.tsx",
  "src/components/boards/board-form.tsx",
  "src/modules/boards/components/board-confirm.tsx",
  "src/modules/boards/components/board-workspace.tsx",
  "src/components/shell/use-drawing-save.ts",
  "src/modules/whiteboard/components/whiteboard-form.tsx",
  "src/components/ui/record-dialogs.tsx",
  "src/modules/meetings/components/minutes-editor.tsx",
  "src/modules/meetings/components/minutes-forms.tsx",
  "src/modules/meetings/components/participants-panel.tsx",
  "src/modules/meetings/components/meeting-header-form.tsx",
  "src/modules/meetings/components/minutes-print-templates.tsx",
];

/** Exact count of non-mutation `router.refresh()` calls (conflict reload / poll / manual refresh). */
const NON_SAVE_REFRESHES: Record<string, number> = {
  "src/components/ui/form/use-sheet-form-actions.ts": 1,
  "src/modules/todo-items/components/todo-item-sheet.tsx": 1,
  "src/modules/todo-items/components/todo-recurrence-section.tsx": 1,
  "src/modules/boards/components/board-workspace.tsx": 2,
  "src/modules/meetings/components/minutes-editor.tsx": 1,
  "src/modules/meetings/components/minutes-forms.tsx": 1,
  "src/modules/meetings/components/participants-panel.tsx": 1,
  "src/modules/meetings/components/meeting-header-form.tsx": 1,
};

const LISTENERS = new Set(["src/components/shell/cross-window-sync.tsx"]);

/**
 * The shell's own refreshes, which correct this window's first render rather than report a save:
 * the viewer's time zone reaching the server (ADR-0077). Nothing changed, so there is nothing to
 * tell the other windows.
 */
const SHELL_REFRESHERS = new Set(["src/components/shell/viewer-time-zone.tsx"]);

/** Reloads figures that changed since the page was read; this window saved nothing. */
const STALE_PAGE_REFRESHERS = new Set(["src/modules/governance/components/health-causes.tsx"]);

/** Read their own counts, or whether the session still stands, when the window comes back; no page is reloaded. */
const OWN_FOCUS_READERS = new Set([
  "src/components/shell/use-section-markers.ts",
  "src/components/ui/session-ended.tsx",
]);

const sources = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(process.cwd(), path)).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

describe("cross-window sync", () => {
  it("the app shell mounts the listener", () => {
    expect(read("src/components/shell/app-shell.tsx")).toMatch(/<CrossWindowSync \/>/);
  });

  it("desktop windows share one session, so the channel reaches all of them", () => {
    expect(read("electron/main.ts")).not.toMatch(/partition|fromPartition/);
  });

  it("every view that reloads after a save also tells the other windows", () => {
    const silent = [...sources("src/components"), ...sources("src/modules")].filter(
      (path) =>
        !LISTENERS.has(path) &&
        !SHELL_REFRESHERS.has(path) &&
        !STALE_PAGE_REFRESHERS.has(path) &&
        /router\.refresh\(\);/.test(read(path)) &&
        !read(path).includes('import { notifySaved } from "@/lib/cross-window";'),
    );
    expect(silent).toEqual([]);
  });

  it("no view keeps its own refresh-on-focus", () => {
    const own = [...sources("src/components"), ...sources("src/modules")].filter(
      (path) =>
        /useRefreshOnFocus|addEventListener\("focus"/.test(read(path)) &&
        !LISTENERS.has(path) &&
        !OWN_FOCUS_READERS.has(path),
    );
    expect(own).toEqual([]);
  });

  it.each(POSTERS)(
    "%s tells the other windows after each save and never on bare reloads",
    (path) => {
      const source = read(path);
      expect(source).toContain('import { notifySaved } from "@/lib/cross-window";');
      const refreshes = source.match(/router\.refresh\(\);/g)?.length ?? 0;
      const posts = source.match(/notifySaved\(/g)?.length ?? 0;
      const nonSave = NON_SAVE_REFRESHES[path] ?? 0;
      expect(posts).toBeGreaterThanOrEqual(Math.max(1, refreshes - nonSave));
      expect(posts).toBeGreaterThan(0);
      // Conflict reload / error-refresh handlers must never broadcast notifySaved().
      expect(source).not.toMatch(
        /const\s+reload\w*\s*=\s*(?:\(\)|useCallback\(\(\)\s*=>)\s*\{[^}]*notifySaved\(/,
      );
    },
  );

  it("wires notifySaved onto TodoItemSheet.onDelete and Minutes mutations rather than Reload buttons", () => {
    const todoSheet = read("src/modules/todo-items/components/todo-item-sheet.tsx");
    expect(todoSheet).toMatch(/const\s+onDelete\s*=[\s\S]*?notifySaved\(\)/);

    const minutesEditor = read("src/modules/meetings/components/minutes-editor.tsx");
    expect(minutesEditor).toMatch(/const\s+answer\s*=[\s\S]*?notifySaved\(\)/);
    const failureBlock =
      minutesEditor.match(/const\s+failureAlert\s*=[\s\S]*?\n\s*\)\s*:\s*null;/)?.[0] ?? "";
    expect(failureBlock).not.toContain("notifySaved(");

    const minutesForms = read("src/modules/meetings/components/minutes-forms.tsx");
    expect(minutesForms).toMatch(/const\s+onSubmit\s*=[\s\S]*?notifySaved\(\)/);
    const staleBlock = minutesForms.match(/\{stale\s*\?[\s\S]*?:\s*null\}/)?.[0] ?? "";
    expect(staleBlock).not.toContain("notifySaved(");

    const participants = read("src/modules/meetings/components/participants-panel.tsx");
    expect(participants).toMatch(/const\s+onSubmit\s*=[\s\S]*?notifySaved\(\)/);
    const participantsReload =
      participants.match(/const\s+reload\s*=\s*\(\)\s*=>\s*\{[^}]*\}/)?.[0] ?? "";
    expect(participantsReload).not.toBe("");
    expect(participantsReload).not.toContain("notifySaved(");
  });
});
