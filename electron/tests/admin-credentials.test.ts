import type { MessageBoxOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import { showAdminCredentials } from "../admin-credentials";
import { desktopAdmin as copy } from "../../src/lib/messages/common";

type Press = "enter" | "escape" | string;

function person(presses: Press[]) {
  const seen: MessageBoxOptions[] = [];
  const copyText = vi.fn();
  const ask = async (options: MessageBoxOptions) => {
    seen.push(options);
    const press = presses.shift();
    if (press === undefined) throw new Error("still open");
    if (press === "enter") return { response: options.defaultId! };
    if (press === "escape") return { response: options.cancelId! };
    return { response: options.buttons!.indexOf(press) };
  };
  return { seen, copyText, show: () => showAdminCredentials({ ask, copyText }, "Abcd-Efgh", "Hi") };
}

describe("the administrator password box", () => {
  it.each([["enter"], ["escape"]])("cannot be ended by pressing %s over and over", async (key) => {
    const p = person(Array<Press>(20).fill(key));
    await expect(p.show()).rejects.toThrow("still open");
  });

  it("cannot be ended by mixing Enter and Esc", async () => {
    const p = person(Array.from({ length: 40 }, (_, i) => (i % 3 ? "escape" : "enter")));
    await expect(p.show()).rejects.toThrow("still open");
  });

  it("ends once the person says the password is saved", async () => {
    const p = person([copy.copyPassword, copy.next, copy.saved]);
    await p.show();
    expect(p.copyText).toHaveBeenCalledExactlyOnceWith("Abcd-Efgh");
    expect(p.seen[0]!.detail).not.toContain("Copied");
    expect(p.seen[1]!.detail).toContain("Copied");
  });

  it("shows the password again when asked", async () => {
    const p = person([copy.next, copy.showAgain, copy.next, copy.saved]);
    await p.show();
    expect(p.seen[2]!.detail).toContain("Abcd-Efgh");
  });
});
