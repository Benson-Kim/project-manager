import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  asksBeforeHistory,
  askBeforeLeaving,
  askIfGuarded,
  keptPage,
  leaveEvent,
  LEAVE_CANCELLED,
  LEAVE_CHECK,
  LEAVE_CONFIRMED,
} from "@/components/ui/form/unsaved-guard";

const HERE = "http://app.test/whiteboard?board=1";

function asker(target: EventTarget) {
  const asked: (() => void)[] = [];
  target.addEventListener("before-navigate", (event) => {
    event.preventDefault();
    asked.push((event as CustomEvent<{ resume: () => void }>).detail.resume);
  });
  return asked;
}

describe("asking before the app moves on its own", () => {
  it("does not ask when nothing is unsaved", () => {
    const go = vi.fn();
    expect(askBeforeLeaving(go, { target: new EventTarget(), current: HERE })).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it("asks once though two parts are unsaved, and goes once when confirmed", () => {
    const target = new EventTarget();
    const first = asker(target);
    const second = asker(target);
    const order: string[] = [];
    target.addEventListener(LEAVE_CONFIRMED, () => order.push("confirmed"));
    const go = vi.fn(() => order.push("go"));

    expect(askBeforeLeaving(go, { target, current: HERE })).toBe(true);
    expect([first.length, second.length]).toEqual([1, 0]);
    expect(go).not.toHaveBeenCalled();
    first[0]!();
    expect(order).toEqual(["confirmed", "go"]);
  });

  it("does not ask to open the page already open", () => {
    const target = new EventTarget();
    const asked = asker(target);
    const options = { target, current: HERE, href: "/whiteboard?board=1" };
    expect(askBeforeLeaving(vi.fn(), options)).toBe(false);
    expect(asked).toHaveLength(0);
    expect(askBeforeLeaving(vi.fn(), { ...options, href: "?board=2" })).toBe(true);
  });

  it("hands the same event shape to the guards' own navigations", () => {
    const target = new EventTarget();
    const asked = asker(target);
    const confirmed = vi.fn();
    target.addEventListener(LEAVE_CONFIRMED, confirmed);
    const go = vi.fn();
    const event = leaveEvent(go, target);
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    asked[0]!();
    expect([confirmed.mock.calls.length, go.mock.calls.length]).toEqual([1, 1]);
  });

  it("names the event that puts the guards back", () => {
    expect(LEAVE_CANCELLED).not.toBe(LEAVE_CONFIRMED);
  });
});

describe("a history call", () => {
  it("asks when it leaves the page", () => {
    expect(asksBeforeHistory(null, "/todo", HERE)).toBe(true);
    expect(asksBeforeHistory(null, "/whiteboard?board=1", HERE)).toBe(false);
  });

  it("does not ask when it only names the page already open", () => {
    expect(asksBeforeHistory(keptPage(), "/whiteboard?board=2", HERE)).toBe(false);
    expect(keptPage()).not.toBe(keptPage());
  });
});

describe("a list that changes its own address", () => {
  const guard = (target: EventTarget) =>
    target.addEventListener(LEAVE_CHECK, (event) => event.preventDefault());

  it("asks before it moves while a guard is up, and moves once confirmed", () => {
    const target = new EventTarget();
    guard(target);
    const asked = asker(target);
    const go = vi.fn();
    askIfGuarded(go, { target, current: HERE, href: "?board=1&q=plan" });
    expect(asked).toHaveLength(1);
    expect(go).not.toHaveBeenCalled();
    asked[0]!();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a form that took its guard down when it was saved", () => {
    const target = new EventTarget();
    const asked = asker(target);
    const go = vi.fn();
    askIfGuarded(go, { target, current: HERE, href: "?board=2" });
    expect(asked).toHaveLength(0);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("moves once when a guard is up but nothing asks, or the address stays", () => {
    const target = new EventTarget();
    guard(target);
    const go = vi.fn();
    askIfGuarded(go, { target, current: HERE, href: "?board=2" });
    const asked = asker(target);
    askIfGuarded(go, { target, current: HERE, href: "?board=1" });
    expect(asked).toHaveLength(0);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("goes through the router that asks, never straight to Next's", () => {
    const direct = readdirSync("src", { recursive: true })
      .map((name) => `src/${String(name).replaceAll("\\", "/")}`)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes("/tests/"))
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        const list =
          file.startsWith("src/components/ui/data-view/") ||
          file.startsWith("src/components/boards/") ||
          /<DataView\b|useListUrlState\(|\bonOpen=/.test(text);
        const moves = [...text.matchAll(/router\.(?:push|replace)\((?!["`]\/login)/g)];
        return list && /\buseRouter\(\)/.test(text) && moves.length > 0;
      });
    expect(direct).toEqual([]);
  });

  it("asks before an ended session takes a budget sheet to sign-in", () => {
    const text = readFileSync("src/modules/financials/components/use-financial-action.ts", "utf8");
    expect(text).toContain('asking.push("/login?reason=expired")');
    expect(text).not.toMatch(/\brouter\.(?:push|replace)\(/);
  });
});
