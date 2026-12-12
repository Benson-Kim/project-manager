import { describe, expect, it } from "vitest";
import { PictureResizeKeys, richTextExtensions } from "../extensions";

/**
 * The editor itself needs a browser, so the drag handles and the keystroke are proven end to end
 * (e2e/notes.spec.ts). What is checked here is the wiring: the picture node is resizable, its size
 * is a pair of attributes rather than a style, and the keystroke exists and keeps out of the way
 * of everything that is not a selected picture.
 */

const image = richTextExtensions.find((extension) => extension.name === "image");

const imageAttributes = () =>
  (
    image?.config as { addAttributes?: (this: { options: unknown }) => Record<string, unknown> }
  ).addAttributes?.call({ options: image?.options }) ?? {};

const shortcutsFor = (selection: unknown) =>
  (
    PictureResizeKeys.config.addKeyboardShortcuts as unknown as (this: {
      editor: { state: { selection: unknown } };
    }) => Record<string, () => boolean>
  ).call({ editor: { state: { selection } } });

describe("a picture can be resized (X4)", () => {
  it("turns the resize on, by the corners, keeping the proportions", () => {
    expect(image?.options.resize).toEqual({
      enabled: true,
      directions: ["top-left", "top-right", "bottom-left", "bottom-right"],
      minWidth: 48,
      alwaysPreserveAspectRatio: true,
    });
  });

  it("stores the size as width and height, never as a style", () => {
    const names = Object.keys(imageAttributes());
    expect(names).toContain("width");
    expect(names).toContain("height");
    expect(names).not.toContain("style");
  });

  it("binds the keyboard resize to both arrows", () => {
    expect(Object.keys(shortcutsFor({})).sort()).toEqual([
      "Mod-Shift-ArrowLeft",
      "Mod-Shift-ArrowRight",
    ]);
  });

  it("leaves the keystroke alone when a picture is not selected", () => {
    const shortcuts = shortcutsFor({ from: 0, to: 4 });
    expect(shortcuts["Mod-Shift-ArrowRight"]!()).toBe(false);
    expect(shortcuts["Mod-Shift-ArrowLeft"]!()).toBe(false);
  });

  it("disables markdown ![alt](url) input rules on SafeImage", () => {
    const addInputRules = (image?.config as { addInputRules?: () => unknown[] }).addInputRules;
    expect(addInputRules?.call(image)).toEqual([]);
  });
});
