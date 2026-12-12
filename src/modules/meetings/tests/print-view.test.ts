import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/projects/7/meetings/2/print",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));
vi.mock("@/components/ui/announcer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("../actions/print-layout", () => ({
  setMeetingPrintLayoutAction: vi.fn(),
  createPrintTemplateAction: vi.fn(),
  updatePrintTemplateAction: vi.fn(),
  deletePrintTemplateAction: vi.fn(),
  setDefaultPrintTemplateAction: vi.fn(),
}));

import { MinutesPrintView } from "../components/minutes-print-view";
import { MinutesPrintTemplates, templateDetails } from "../components/minutes-print-templates";
import {
  directionKey,
  offersKeep,
  printDirection,
  readDirection,
  recallDirection,
  rememberDirection,
} from "../print-direction";
import {
  BUILT_IN_LAYOUT,
  layoutJson,
  printPageName,
  setStyle,
  withOrientation,
  type MinutesLayout,
} from "../schemas/print-layout";
import type { PrintTemplateRow } from "../schemas/print-template";
import { ME, PROJECT, workspace } from "./print-fixtures";

const LANDSCAPE: MinutesLayout = {
  ...BUILT_IN_LAYOUT,
  page: { size: "A4", orientation: "landscape" },
};

function view({
  meetingLayout = null,
  templates = [],
  canEdit = true,
}: {
  meetingLayout?: MinutesLayout | null;
  templates?: PrintTemplateRow[];
  canEdit?: boolean;
} = {}): string {
  const ws = workspace();
  ws.meeting = { ...ws.meeting, PrintLayoutJson: meetingLayout ? layoutJson(meetingLayout) : null };
  return renderToStaticMarkup(
    createElement(MinutesPrintView, {
      workspace: ws,
      projectId: PROJECT,
      projectName: "Bridge works",
      userId: ME,
      today: "2026-03-10",
      templates,
      canEdit,
      canShare: false,
      views: { points: {}, sections: {}, meeting: {} },
      backHref: `/projects/${PROJECT}/meetings/2`,
    }),
  );
}

const mainTag = (markup: string) => markup.slice(markup.indexOf("<main"), markup.indexOf(">") + 1);
const pressed = (markup: string, direction: string) =>
  new RegExp(`<button[^>]*aria-pressed="true"[^>]*data-testid="orientation-${direction}"`).test(
    markup,
  );

function template(over: Partial<PrintTemplateRow>, layout: MinutesLayout): PrintTemplateRow {
  return {
    MinutesPrintTemplateId: 1,
    Name: "Board pack",
    OwnerUserId: ME,
    ProjectId: null,
    LayoutJson: layoutJson(layout),
    IsDefault: false,
    CanEdit: true,
    RowVer: 1,
    ...over,
  };
}

describe("the page direction on the print page", () => {
  it("starts from the meeting's own layout and names its page rule", () => {
    const markup = view({ meetingLayout: LANDSCAPE });
    expect(mainTag(markup)).toContain('style="page:minutesLandscape"');
    expect(mainTag(markup)).toContain('data-orientation="landscape"');
    expect(pressed(markup, "landscape")).toBe(true);
    expect(pressed(markup, "portrait")).toBe(false);
  });

  it("starts portrait on the standard layout", () => {
    const markup = view();
    expect(mainTag(markup)).toContain('style="page:minutes"');
    expect(pressed(markup, "portrait")).toBe(true);
  });

  it("starts from the default template when the meeting has no layout of its own", () => {
    const letter = setStyle(
      {
        ...BUILT_IN_LAYOUT,
        page: { size: "Letter", orientation: "landscape" },
        footer: { text: "", showPageNumbers: true },
      },
      { margins: "narrow" },
    );
    const markup = view({ templates: [template({ IsDefault: true }, letter)] });
    expect(mainTag(markup)).toContain('style="page:minutesLetterLandscapeNumberedNarrow"');
    expect(markup).toContain("w-[279mm]");
  });

  it("shows the paper as wide as the direction it prints in", () => {
    expect(view({ meetingLayout: LANDSCAPE })).toContain("w-[297mm]");
    expect(view()).toContain("w-[210mm]");
  });

  it("has nothing to keep until the direction is turned", () => {
    const markup = view({ meetingLayout: LANDSCAPE });
    expect(markup).not.toContain('data-testid="print-direction-keep"');
    expect(markup).toContain('data-testid="print-direction"');
    expect(markup).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-testid="print-format"/);
    expect(markup).not.toContain('data-testid="print-format-panel"');
  });

  it("sets no style on the page but its page rule", () => {
    const markup = view({ meetingLayout: setStyle(LANDSCAPE, { typeface: "serif" }) });
    const styles = markup.match(/style="[^"]*"/g) ?? [];
    expect(styles).toEqual(['style="page:minutesLandscape"']);
  });

  it("switches the page rule with the direction and keeps the paper, numbers and margins", () => {
    const layout = setStyle(
      {
        ...BUILT_IN_LAYOUT,
        page: { size: "Letter", orientation: "portrait" },
        footer: { text: "", showPageNumbers: true },
      },
      { margins: "wide" },
    );
    expect(printPageName(layout)).toBe("minutesLetterNumberedWide");
    expect(printPageName(withOrientation(layout, "landscape"))).toBe(
      "minutesLetterLandscapeNumberedWide",
    );
    expect(withOrientation(layout, "portrait")).toBe(layout);
    expect(withOrientation(layout, "landscape").style).toEqual(layout.style);
  });
});

describe("keeping or remembering the direction", () => {
  it("prints what was picked here, over anything kept", () => {
    expect(
      printDirection({
        picked: "landscape",
        remembered: "portrait",
        layout: "portrait",
        canEdit: false,
      }),
    ).toBe("landscape");
    expect(
      printDirection({ picked: "portrait", remembered: null, layout: "landscape", canEdit: true }),
    ).toBe("portrait");
  });

  it("brings back a reader's remembered direction when they may not change the meeting", () => {
    expect(
      printDirection({ picked: null, remembered: "landscape", layout: "portrait", canEdit: false }),
    ).toBe("landscape");
    expect(
      printDirection({ picked: null, remembered: null, layout: "landscape", canEdit: false }),
    ).toBe("landscape");
  });

  it("follows the meeting's own layout for a reader who may change it", () => {
    expect(
      printDirection({ picked: null, remembered: "landscape", layout: "portrait", canEdit: true }),
    ).toBe("portrait");
  });

  it("offers Keep for this meeting only to a reader who may change it, once turned", () => {
    expect(offersKeep({ canEdit: true, shown: "landscape", stored: "portrait" })).toBe(true);
    expect(offersKeep({ canEdit: true, shown: "portrait", stored: "portrait" })).toBe(false);
    expect(offersKeep({ canEdit: false, shown: "landscape", stored: "portrait" })).toBe(false);
  });

  it("remembers per reader and per meeting", () => {
    expect(directionKey(3, 2)).not.toBe(directionKey(4, 2));
    expect(directionKey(3, 2)).not.toBe(directionKey(3, 5));
    const stored = new Map<string, string>();
    const store = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    };
    expect(recallDirection(store, directionKey(3, 2))).toBeNull();
    rememberDirection(store, directionKey(3, 2), "landscape");
    expect(recallDirection(store, directionKey(3, 2))).toBe("landscape");
    expect(recallDirection(store, directionKey(4, 2))).toBeNull();
  });

  it("reads anything else in storage as nothing remembered", () => {
    expect(readDirection("sideways")).toBeNull();
    expect(readDirection("")).toBeNull();
    expect(readDirection(null)).toBeNull();
    expect(readDirection("portrait")).toBe("portrait");
  });

  it("carries on when the browser refuses storage", () => {
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(recallDirection(refusing, "k")).toBeNull();
    expect(() => rememberDirection(refusing, "k", "landscape")).not.toThrow();
    expect(recallDirection(null, "k")).toBeNull();
  });

  it("keeps the direction through the meeting's own save and its version check", () => {
    const hook = readFileSync("src/modules/meetings/components/use-minutes-layout.ts", "utf8");
    expect(hook).toContain("setMeetingPrintLayoutAction({");
    expect(hook).toContain('setStatus(stale ? "conflict" : "failed")');
    expect(hook).toContain("if (!canEdit) rememberDirection(");
    const keep = hook.slice(hook.indexOf("const keepDirection"), hook.indexOf("const recovery"));
    expect(keep.indexOf("setDraft(kept)")).toBeLessThan(keep.indexOf("save(kept)"));
  });

  it("shows the editor's print layout in the same direction and on the same paper", () => {
    for (const file of ["minutes-print-layout.tsx", "minutes-print-view.tsx"]) {
      const text = readFileSync(`src/modules/meetings/components/${file}`, "utf8");
      expect(text, file).toContain("useMinutesLayout({");
      expect(text, file).toContain("<MinutesPaper layout={layout}>");
    }
  });
});

describe("the template picker", () => {
  it("names each template's paper, direction and typeface", () => {
    const row = template(
      {},
      setStyle(
        { ...BUILT_IN_LAYOUT, page: { size: "Letter", orientation: "landscape" } },
        {
          typeface: "serif",
        },
      ),
    );
    expect(templateDetails(row)).toBe("Letter, Landscape, Serif");
    expect(templateDetails(template({}, BUILT_IN_LAYOUT))).toBe("A4, Portrait, Sans serif");
    expect(templateDetails({ LayoutJson: "{" })).toBeNull();
  });

  it("lists them with their details, and lets any reader save their own", () => {
    const markup = renderToStaticMarkup(
      createElement(MinutesPrintTemplates, {
        templates: [template({ Name: "Board pack" }, LANDSCAPE)],
        layout: BUILT_IN_LAYOUT,
        projectId: PROJECT,
        canApply: true,
        canWrite: true,
        canShare: false,
        onApply: () => undefined,
      }),
    );
    expect(markup).toContain("Board pack · A4, Landscape, Sans serif");
    expect(markup).toContain('data-testid="print-template-save-as"');
    expect(markup).not.toMatch(/data-testid="print-template-apply"[^>]*disabled/);
  });

  it("offers no template writes where the page says the reader may not", () => {
    const markup = renderToStaticMarkup(
      createElement(MinutesPrintTemplates, {
        templates: [template({}, LANDSCAPE)],
        layout: BUILT_IN_LAYOUT,
        projectId: PROJECT,
        canApply: false,
        canWrite: false,
        canShare: false,
        onApply: () => undefined,
      }),
    );
    expect(markup).not.toContain('data-testid="print-template-save-as"');
  });
});
