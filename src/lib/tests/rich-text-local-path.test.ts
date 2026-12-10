import { describe, expect, it, vi } from "vitest";
import { LocalPathMark } from "@/components/ui/rich-text/extensions";
import { activateRichTextLink } from "@/components/ui/rich-text/local-path-view";
import { messages } from "@/lib/messages";
import {
  BLOCKED_LOCAL_EXTENSIONS,
  isAllowedLinkHref,
  localPathPasteRanges,
  localPathProblem,
  parseLinkInput,
} from "../rich-text/links";
import { sanitizeRichText } from "../rich-text/sanitize";

const FOLDER = String.raw`C:\Users\maina\Documents\CIUSS Pilot 2025`;

describe("local folder links (ADR-0075)", () => {
  it("accepts a drive folder path, with either slash and a trailing slash", () => {
    expect(parseLinkInput(`  ${FOLDER}  `)).toEqual({ kind: "localPath", path: FOLDER });
    expect(localPathProblem("D:/Shared/Reports/")).toBeNull();
    expect(localPathProblem(String.raw`C:\Projects\Plan v2.0`)).toBeNull();
    expect(localPathProblem(String.raw`C:\Reports\summary.pdf`)).toBeNull();
  });

  it.each(BLOCKED_LOCAL_EXTENSIONS)("refuses .%s as an executable", (extension) => {
    expect(localPathProblem(String.raw`C:\Tools\setup.${extension}`)).toBe("executable");
    expect(localPathProblem(String.raw`C:\Tools\SETUP.${extension.toUpperCase()}`)).toBe(
      "executable",
    );
  });

  it("refuses executables hidden behind trailing dots, spaces or slashes", () => {
    for (const path of [
      String.raw`C:\a\run.exe.`,
      String.raw`C:\a\run.exe. `,
      String.raw`C:\a\run.lnk\ `,
      "C:/a/run.bat/",
    ]) {
      expect(localPathProblem(path)).toBe("executable");
    }
  });

  it("refuses UNC shares, traversal, control and unsafe characters, file: and script URLs", () => {
    for (const path of [
      String.raw`\\attacker\share\folder`,
      "//attacker/share",
      String.raw`C:\Users\..\Windows\System32`,
      String.raw`C:\Users\.\x`,
      `C:\\Users\\a${String.fromCharCode(0)}b`,
      `C:\\Users\\a${String.fromCharCode(10)}b`,
      String.raw`C:\a\b.txt:hidden`,
      String.raw`C:\a\<script>`,
      String.raw`C:\a\"x"`,
      String.raw`C:\a\b|c`,
      String.raw`C:\a\b?c`,
      String.raw`C:\a\b*c`,
      String.raw`C:\Folder.{ED7BA470-8E54-465E-825C-99712043E01C}`,
      String.raw`C:\{20D04FE0-3AEA-1069-A2D8-08002B30309D}`,
      "file:///C:/Users/x",
      "javascript:alert(1)",
      "C:",
      "Users\\x",
      `C:\\${"a".repeat(300)}`,
    ]) {
      expect(localPathProblem(path), path).toBe("invalid");
    }
    expect(parseLinkInput("file:///C:/Users/x")).toEqual({ kind: "refused", reason: "invalid" });
    expect(parseLinkInput("javascript:alert(1)")).toEqual({ kind: "refused", reason: "invalid" });
    expect(parseLinkInput(String.raw`C:\Tools\setup.exe`)).toEqual({
      kind: "refused",
      reason: "executable",
    });
    expect(isAllowedLinkHref(FOLDER)).toBe(false);
  });

  it("still reads web and e-mail addresses as links", () => {
    expect(parseLinkInput("example.com/page")).toEqual({
      kind: "url",
      href: "https://example.com/page",
    });
    expect(parseLinkInput("a@b.co")).toEqual({ kind: "url", href: "mailto:a@b.co" });
  });
});

const KEYBOARD = 'tabindex="0" role="link"';

describe("sanitizer keeps local folder links only as data-local-path", () => {
  it("sets its own tabindex and role and drops the ones that came in", () => {
    const hostile = 'tabindex="-1" role="button"';
    expect(sanitizeRichText(`<p><a data-local-path="${FOLDER}" ${hostile}>x</a></p>`)).toBe(
      `<p><a data-local-path="${FOLDER}" ${KEYBOARD}>x</a></p>`,
    );
    expect(sanitizeRichText(`<p><a href="https://example.com" ${hostile}>x</a></p>`)).toBe(
      '<p><a href="https://example.com" rel="noopener noreferrer">x</a></p>',
    );
    expect(sanitizeRichText(`<p><a ${KEYBOARD}>x</a></p>`)).toBe("<p><span>x</span></p>");
  });

  it("keeps a valid folder link with no href", () => {
    const html = sanitizeRichText(`<p><a data-local-path="${FOLDER}">Pilot folder</a></p>`);
    expect(html).toBe(`<p><a data-local-path="${FOLDER}" ${KEYBOARD}>Pilot folder</a></p>`);
  });

  it("drops executables, UNC, file: and javascript: to plain text", () => {
    for (const anchor of [
      String.raw`<a data-local-path="C:\Tools\setup.exe">x</a>`,
      String.raw`<a data-local-path="C:\Tools\run.ps1">x</a>`,
      String.raw`<a data-local-path="C:\Tools\app.lnk">x</a>`,
      String.raw`<a data-local-path="C:\Tools\go.bat">x</a>`,
      String.raw`<a data-local-path="\\attacker\share">x</a>`,
      `<a href="file:///C:/Users/x">x</a>`,
      `<a href="javascript:alert(1)">x</a>`,
      `<a data-local-path="javascript:alert(1)">x</a>`,
    ]) {
      expect(sanitizeRichText(`<p>${anchor}</p>`), anchor).toBe("<p><span>x</span></p>");
    }
  });

  it("never pairs a local path with an href and strips event handlers", () => {
    const html = sanitizeRichText(
      `<p><a href="javascript:alert(1)" data-local-path="${FOLDER}" onclick="alert(1)">x</a></p>`,
    );
    expect(html).toBe("<p><span>x</span></p>");
    const kept = sanitizeRichText(
      `<p><a data-local-path="${FOLDER}" onmouseover="alert(1)" style="x">x</a></p>`,
    );
    expect(kept).toBe(`<p><a data-local-path="${FOLDER}" ${KEYBOARD}>x</a></p>`);
  });

  it("escapes markup inside the stored path", () => {
    const html = sanitizeRichText(
      `<p><a data-local-path='C:\\a\\"><img src=x onerror=alert(1)>'>x</a></p>`,
    );
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("data-local-path");
  });

  it("judges the decoded path, so entities cannot smuggle a share, a program or a quote", () => {
    for (const encoded of [
      "&#92;&#92;attacker&#92;share",
      "C:&#92;Tools&#92;setup&#46;exe",
      "C:&#92;a&#34; onmouseover=&#34;alert(1)",
      "&#106;avascript:alert(1)",
    ]) {
      const html = sanitizeRichText(`<p><a data-local-path="${encoded}">x</a></p>`);
      expect(html, encoded).toBe("<p><span>x</span></p>");
    }
  });
});

describe("activating a rich-text link", () => {
  const press = (
    type: string,
    init: object,
    { inEditor = false, attrs = { "data-local-path": FOLDER } as Record<string, string> } = {},
  ) => {
    const anchor = {
      closest: (selector: string): unknown =>
        selector.startsWith("a[") || selector.includes("a[href]") ? anchor : inEditor ? {} : null,
      getAttribute: (name: string) => attrs[name] ?? null,
    };
    const event = { type, ...init, target: anchor, preventDefault: vi.fn() };
    const open = vi.fn(async () => ({ ok: true as const }));
    const openUrl = vi.fn();
    const openMail = vi.fn();
    const fail = vi.fn();
    activateRichTextLink(event as unknown as Event, { open, openUrl, openMail, fail });
    return { open, openUrl, openMail, fail, preventDefault: event.preventDefault };
  };

  it.each([
    ["click", { button: 0 }],
    ["keydown", { key: "Enter" }],
  ])("opens the folder on %s outside an editor", (type, init) => {
    const { open, preventDefault } = press(type, init);
    expect(open).toHaveBeenCalledWith(FOLDER);
    expect(preventDefault).toHaveBeenCalled();
  });

  // X3: in a note the text is inside an editor, which is where the client clicked.
  it.each([
    ["a plain click", "click", { button: 0 }],
    ["Ctrl+click", "click", { button: 0, ctrlKey: true }],
    ["Cmd+click", "click", { button: 0, metaKey: true }],
  ])("opens the folder on %s inside an editor", (_name, type, init) => {
    const { open, preventDefault } = press(type, init, { inEditor: true });
    expect(open).toHaveBeenCalledWith(FOLDER);
    expect(preventDefault).toHaveBeenCalled();
  });

  it("opens a web address inside an editor in a new tab", () => {
    const { openUrl, open } = press(
      "click",
      { button: 0 },
      { inEditor: true, attrs: { href: "https://example.com/page" } },
    );
    expect(openUrl).toHaveBeenCalledWith("https://example.com/page");
    expect(open).not.toHaveBeenCalled();
  });

  it("hands an e-mail address to the mail app, not to a new tab", () => {
    const { openMail, openUrl } = press(
      "click",
      { button: 0 },
      { inEditor: true, attrs: { href: "mailto:a@b.co" } },
    );
    expect(openMail).toHaveBeenCalledWith("mailto:a@b.co");
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("refuses an address the sanitiser would never keep", () => {
    const { openUrl, fail } = press(
      "click",
      { button: 0 },
      { inEditor: true, attrs: { href: "javascript:alert(1)" } },
    );
    expect(openUrl).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalled();
  });

  it("says where a folder opens when there is no desktop app to open it", () => {
    const anchor = {
      closest: (selector: string): unknown => (selector.startsWith("a[") ? anchor : null),
      getAttribute: (name: string) => (name === "data-local-path" ? FOLDER : null),
    };
    const fail = vi.fn();
    activateRichTextLink(
      { type: "click", button: 0, target: anchor, preventDefault: vi.fn() } as unknown as Event,
      { open: undefined, openUrl: vi.fn(), openMail: vi.fn(), fail },
    );
    expect(fail).toHaveBeenCalledWith(messages.richText.localPathWebOnly);
  });

  it("refuses an anchor that carries both a path and an address", () => {
    const { open, openUrl, fail } = press(
      "click",
      { button: 0 },
      { attrs: { "data-local-path": FOLDER, href: "https://example.com" } },
    );
    expect(open).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalled();
  });

  it.each([
    // Enter writes a new line inside an editor; Ctrl+Enter is its line break.
    ["a plain Enter inside the editor", "keydown", { key: "Enter" }, true],
    ["Ctrl+Enter inside the editor", "keydown", { key: "Enter", ctrlKey: true }, true],
    ["a held Enter", "keydown", { key: "Enter", repeat: true }, false],
    ["another key", "keydown", { key: " " }, false],
    ["a right click", "click", { button: 2 }, false],
  ])("ignores %s", (_name, type, init, inEditor) => {
    const { open, preventDefault } = press(type, init, { inEditor });
    expect(open).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});

describe("a pasted folder path becomes a link (X3)", () => {
  it("links a whole line that is a path, spaces in folder names and all", () => {
    expect(localPathPasteRanges(FOLDER)).toEqual([{ index: 0, text: FOLDER }]);
    expect(localPathPasteRanges(`  ${FOLDER}\r`)).toEqual([{ index: 2, text: FOLDER }]);
  });

  it("links every path when a list of them is pasted", () => {
    const second = String.raw`D:\Shared\Reports`;
    expect(localPathPasteRanges(`${FOLDER}\n${second}`)).toEqual([
      { index: 0, text: FOLDER },
      { index: FOLDER.length + 1, text: second },
    ]);
  });

  it("leaves a path inside a sentence, a program and a share as plain text", () => {
    expect(localPathPasteRanges(`See ${FOLDER} for the files`)).toEqual([]);
    expect(localPathPasteRanges(String.raw`C:\Tools\setup.exe`)).toEqual([]);
    expect(localPathPasteRanges(String.raw`C:\Tools\diagram.svg`)).toEqual([]);
    expect(localPathPasteRanges(String.raw`C:\Tools\CON\Notes`)).toEqual([]);
    expect(localPathPasteRanges(String.raw`C:\Tools\NUL.txt`)).toEqual([]);
    expect(localPathPasteRanges(`\u202E ${FOLDER}`)).toEqual([]);
    expect(localPathPasteRanges(String.raw`\server\share\Plans`)).toEqual([]);
    expect(localPathPasteRanges("")).toEqual([]);
    expect(localPathPasteRanges("   \n\n")).toEqual([]);
  });

  it("is the rule the editor pastes with, so the client's gesture makes the link", () => {
    const addPasteRules = LocalPathMark.config.addPasteRules as unknown as (this: {
      type: unknown;
    }) => { find: (text: string) => unknown }[];
    const [rule, ...rest] = addPasteRules.call({ type: {} });
    expect(rest).toHaveLength(0);
    expect(rule?.find(FOLDER)).toEqual([{ index: 0, text: FOLDER }]);
    expect(rule?.find(String.raw`C:\Tools\setup.exe`)).toEqual([]);
  });
});
