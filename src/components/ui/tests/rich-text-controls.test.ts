import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

const surface = () => read("src/components/ui/rich-text/editor-surface.tsx");
const toolbar = () => read("src/components/ui/rich-text/editor-toolbar.tsx");
const meetingPage = () => read("src/app/(app)/projects/[id]/meetings/[meetingId]/page.tsx");

describe("the editor's controls sit at the top, and nowhere else", () => {
  it("has no floating or bubble menu", () => {
    const text = surface() + toolbar();
    expect(text).not.toContain("BubbleMenu");
    expect(text).not.toContain("FloatingMenu");
  });

  it("keeps the one strip at the top as a long document scrolls", () => {
    expect(surface()).toContain('className="sticky top-[var(--editor-toolbar-top,0px)] z-10"');
  });

  it("drops a box's own strip when a page gives it a shared one", () => {
    expect(surface()).toContain("{editable && !shared ? (");
  });

  it("gives the meeting page one strip above all its boxes", () => {
    const page = meetingPage();
    expect(page).toContain("<SharedToolbarScope>");
    expect(page).toContain("<SharedEditorToolbar />");
    expect(page.indexOf("<SharedEditorToolbar />")).toBeLessThan(page.indexOf("<MinutesEditor"));
  });

  it("leaves the strip with the box being worked in, not the last box on the page", () => {
    const text = surface();
    expect(text).toContain("const onFocus = () => take(editor);");
    expect(text).toContain("}, [editor, join, take, give, editable, setLinkOpen, bridge]);");
    // Depending on the whole scope makes every box join again each time the strip changes hands.
    expect(text).not.toContain("}, [editor, shared,");
  });

  it("keeps the strip's functions stable across a handover", () => {
    const scope = read("src/components/ui/rich-text/shared-toolbar.tsx");
    expect(scope).toContain("const join = useCallback(");
    expect(scope).toContain("const release = useCallback(");
    expect(scope).toContain("take: setTaken");
    expect(scope.match(/useCallback\([\s\S]*?\}, \[\]\);/g) ?? []).toHaveLength(2);
  });

  it("gives every form with several boxes one strip for all of them", () => {
    const forms = readdirSync("src/modules", { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".tsx"))
      .map((path) => `src/modules/${path.replaceAll("\\", "/")}`)
      .filter((path) => (read(path).match(/<RichTextEditor\b/g) ?? []).length > 1)
      // Drawn inside the meeting page, which brings the strip.
      .filter((path) => !path.endsWith("meetings/components/meeting-header-form.tsx"));
    expect(forms.length).toBeGreaterThanOrEqual(3);
    expect(forms.filter((path) => !read(path).includes("<SharedToolbarScope>"))).toEqual([]);
  });

  it("reaches the checklist from the top strip and from the keyboard", () => {
    expect(toolbar()).toContain("toggleChecklist()");
    expect(toolbar()).toContain('shortcut="Control+Shift+9"');
    expect(read("src/components/ui/rich-text/checklist-extensions.ts")).toContain(
      '"Mod-Shift-9": () => this.editor.commands.toggleChecklist()',
    );
  });
});
