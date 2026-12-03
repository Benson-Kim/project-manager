"use client";

import type { ReactNode } from "react";
import type { EdgeGeometry, Strip } from "../../canvas/link-layout";
import { LaneStripsContext, LinkLayoutContext } from "./use-link-layout";

/** Hands the drawn lines and the strips they keep off to the edges drawn beneath. */
export function LinkLayoutProvider({
  layout,
  strips,
  children,
}: {
  layout: ReadonlyMap<string, EdgeGeometry>;
  strips: readonly Strip[];
  children: ReactNode;
}) {
  return (
    <LinkLayoutContext.Provider value={layout}>
      <LaneStripsContext.Provider value={strips}>{children}</LaneStripsContext.Provider>
    </LinkLayoutContext.Provider>
  );
}
