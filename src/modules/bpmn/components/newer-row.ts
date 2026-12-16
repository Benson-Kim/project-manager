import type { SaveStatus } from "@/components/shell/use-drawing-save";

/** Whether a refreshed row replaces the drawing on screen: only a newer one, and never unsaved work. */
export const takesNewerRow = (status: SaveStatus, heldRowVer: number, rowVer: number) =>
  status === "saved" && rowVer > heldRowVer;
