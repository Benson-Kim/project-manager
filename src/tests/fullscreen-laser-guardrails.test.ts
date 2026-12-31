import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => [file.replaceAll("\\", "/"), readFileSync(join(SRC, file), "utf8")] as const);

/** Takes its bar from each module (renderToolbar), which builds it from the shared Toolbar. */
const BAR_FROM_CALLER = "components/ui/data-view/data-view.tsx";

/** The toolbars that carry the laser's full-screen button. */
const TOOLBARS: Record<string, string> = {
  Toolbar: "components/ui/toolbar.tsx",
  WbsToolbar: "modules/key-deliverables/components/wbs-toolbar.tsx",
};

describe("full-screen views keep the laser pointer's switch", () => {
  it("each toolbar draws the button", () => {
    const bySource = new Map(sources);
    for (const file of Object.values(TOOLBARS)) {
      expect(bySource.get(file), file).toContain("<FullscreenLaserButton />");
    }
  });

  it("each view that goes full screen renders one of them", () => {
    const views = sources.filter(
      ([file, text]) => file !== BAR_FROM_CALLER && /\buseFullscreen\(/.test(text),
    );
    expect(views.length).toBeGreaterThan(0);
    const toolbar = new RegExp(`<(${Object.keys(TOOLBARS).join("|")})\\b`);
    expect(views.filter(([, text]) => !toolbar.test(text)).map(([file]) => file)).toEqual([]);
  });
});
