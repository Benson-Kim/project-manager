import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sources = readdirSync("src", { recursive: true })
  .map((name) => `src/${String(name).replaceAll("\\", "/")}`)
  .filter((file) => /\.tsx?$/.test(file) && !file.includes("/tests/"));
const read = (file: string) => readFileSync(file, "utf8");

describe("edits that are not saved yet", () => {
  it("forget a cancelled move to another page before a form asks about closing", () => {
    const asking = sources.filter((file) => {
      const text = read(file);
      return text.includes("pendingNavRef = useRef") && /requestClose = /.test(text);
    });
    expect(asking.length).toBeGreaterThan(5);
    for (const file of asking) {
      const close = read(file).split("requestClose = ")[1]!;
      expect(close.slice(0, close.indexOf("setShowUnsaved(true)")), file).toContain(
        "pendingNavRef.current = null;",
      );
    }
  });

  it("stay on screen when a governance report's draft finishes saving", () => {
    const editor = read("src/modules/governance/components/governance-report-editor.tsx");
    const write = editor.slice(
      editor.indexOf("async function writeDraft"),
      editor.indexOf("function saveDraft"),
    );
    expect(write).toContain("setSavedDraft(draftNow);");
    expect(write).not.toContain("applyReportFromServer");
  });

  it("keep the version they started from when governance settings change elsewhere", () => {
    const card = read("src/modules/governance/components/governance-mode-card.tsx");
    expect(card).toContain("rowVer: base.rowVer,");
    expect(card).toContain("(!dirty || sameSettings(serverForm, base))");
  });
});
