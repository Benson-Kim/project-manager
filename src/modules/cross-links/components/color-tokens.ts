import { STICKY_COLORS, type StickyColor } from "../schemas/location";
import { messages } from "@/lib/messages";

export interface StickyColorStyle {
  label: string;
  paperClass: string;
  swatchColor: string;
  inkColor: string;
}

const PAPER_CLASS: Record<StickyColor, string> = {
  teal: "bg-(--sticky-teal) text-(--sticky-teal-ink) border-(--sticky-teal-ink)/40",
  yellow: "bg-(--sticky-yellow) text-(--sticky-yellow-ink) border-(--sticky-yellow-ink)/40",
  orange: "bg-(--sticky-orange) text-(--sticky-orange-ink) border-(--sticky-orange-ink)/40",
  purple: "bg-(--sticky-purple) text-(--sticky-purple-ink) border-(--sticky-purple-ink)/40",
  sky: "bg-(--sticky-sky) text-(--sticky-sky-ink) border-(--sticky-sky-ink)/40",
  red: "bg-(--sticky-red) text-(--sticky-red-ink) border-(--sticky-red-ink)/40",
  pink: "bg-(--sticky-pink) text-(--sticky-pink-ink) border-(--sticky-pink-ink)/40",
  green: "bg-(--sticky-green) text-(--sticky-green-ink) border-(--sticky-green-ink)/40",
  forest: "bg-(--sticky-forest) text-(--sticky-forest-ink) border-(--sticky-forest-ink)/40",
  gray: "bg-(--sticky-gray) text-(--sticky-gray-ink) border-(--sticky-gray-ink)/40",
};

export const STICKY_COLOR_STYLES = Object.fromEntries(
  STICKY_COLORS.map((color) => [
    color,
    {
      label: messages.crossLinks.colors[color],
      paperClass: PAPER_CLASS[color],
      swatchColor: `var(--sticky-${color})`,
      inkColor: `var(--sticky-${color}-ink)`,
    },
  ]),
) as Record<StickyColor, StickyColorStyle>;
