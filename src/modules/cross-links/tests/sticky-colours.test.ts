import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STICKY_COLORS } from "../schemas/location";
import { STICKY_COLOR_STYLES } from "../components/color-tokens";

const css = readFileSync("src/app/globals.css", "utf8").replace(/\r\n/g, "\n");

function token(name: string): string {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(css);
  expect(match, `globals.css defines ${name}`).not.toBeNull();
  return match![1]!;
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

describe("sticky note colours", () => {
  it("offers the ten colours in the order of the picker", () => {
    expect([...STICKY_COLORS]).toEqual([
      "teal",
      "yellow",
      "orange",
      "purple",
      "sky",
      "red",
      "pink",
      "green",
      "forest",
      "gray",
    ]);
  });

  it.each([...STICKY_COLORS])("%s text reads on its fill (4.5:1)", (color) => {
    const ratio = contrast(token(`--sticky-${color}`), token(`--sticky-${color}-ink`));
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  it.each([...STICKY_COLORS])("%s uses its own fill and ink", (color) => {
    const { paperClass, swatchColor, inkColor, label } = STICKY_COLOR_STYLES[color];
    expect(paperClass).toContain(`bg-(--sticky-${color})`);
    expect(paperClass).toContain(`text-(--sticky-${color}-ink)`);
    expect(swatchColor).toBe(`var(--sticky-${color})`);
    expect(inkColor).toBe(`var(--sticky-${color}-ink)`);
    expect(label.length).toBeGreaterThan(0);
  });

  it("gives every colour a different name", () => {
    const labels = STICKY_COLORS.map((color) => STICKY_COLOR_STYLES[color].label);
    expect(new Set(labels).size).toBe(STICKY_COLORS.length);
  });

  it("keeps the same paper in the dark theme and in print", () => {
    const overridden = css.match(/\[data-theme="dark"\]\s*\{[^}]*--sticky-/);
    expect(overridden).toBeNull();
    const printBlocks = css.split("@media print").slice(1).join("\n");
    expect(printBlocks).not.toContain("--sticky-");
  });
});
