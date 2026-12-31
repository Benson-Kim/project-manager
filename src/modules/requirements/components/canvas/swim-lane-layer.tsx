"use client";

import { type KeyboardEvent, useState } from "react";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import type { LaneBand } from "../../canvas/lane-bands";
import { LANE_HEADER_HEIGHT, laneHeaderTop } from "../../canvas/lane-layout";
import { LANE_NAME_MAX } from "../../canvas/swimlanes";

const M = requirementsMessages.canvas.swimLanes;

function LaneName({
  band,
  canEdit,
  onRename,
}: {
  band: LaneBand;
  canEdit: boolean;
  onRename: (laneId: string, name: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [opened, setOpened] = useState(band.name);
  const finish = () => {
    const name = draft?.trim() ?? "";
    if (name && name !== opened && name !== band.name) onRename(band.cluster, name);
    setDraft(null);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") finish();
    if (event.key === "Escape") setDraft(null);
  };
  const text = "min-w-0 flex-1 truncate px-3 text-sm font-semibold text-ink";

  if (draft !== null) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={LANE_NAME_MAX}
        aria-label={M.rename}
        data-testid="swim-lane-name-input"
        className={`nodrag nopan nowheel ${text} bg-surface outline-none`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={onKey}
      />
    );
  }
  return canEdit ? (
    <button
      type="button"
      title={M.rename}
      data-testid="swim-lane-name"
      className={`nopan ${text} cursor-text text-left`}
      onClick={() => {
        setOpened(band.name);
        setDraft(band.name);
      }}
    >
      {band.name}
    </button>
  ) : (
    <p data-testid="swim-lane-name" className={`${text} leading-10`}>
      {band.name}
    </p>
  );
}

/** The lanes drawn behind the cards: one outlined box per lane with its renamable name above it. */
export function SwimLaneLayer({
  lanes,
  canEdit,
  onRename,
}: {
  lanes: readonly LaneBand[];
  canEdit: boolean;
  onRename: (laneId: string, name: string) => void;
}) {
  return lanes.map((band) => {
    const top = laneHeaderTop(band);
    return (
      <div
        key={band.cluster}
        data-testid="swim-lane"
        data-lane-id={band.cluster}
        className="pointer-events-none absolute rounded-md border border-dashed border-line"
        style={{
          transform: `translate(${band.left}px, ${top}px)`,
          width: band.right - band.left,
          height: band.bottom - top,
        }}
      >
        <div
          className="pointer-events-auto flex items-center rounded-t-md border-b border-line bg-surface"
          style={{ height: LANE_HEADER_HEIGHT }}
        >
          <LaneName band={band} canEdit={canEdit} onRename={onRename} />
        </div>
      </div>
    );
  });
}
