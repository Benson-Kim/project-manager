import { messages } from "@/lib/messages";
import { LANE_HEADER_HEIGHT } from "../../canvas/lane-layout";
import { SHEET_HEIGHT, SHEET_WIDTH, type LaneSheets } from "../../canvas/lane-sheets";
import { NODE_HEIGHT, NODE_WIDTH } from "../../canvas/layout";
import { ItemBadge } from "./item-chips";

const M = messages.requirements.canvas.swimLanes;

/**
 * The lanes as the pages that print: one page box each, so the preview shows what the printer gets.
 * Cards are the simple card, drawn at canvas size and scaled with their sheet.
 */
export function LanePrintSheets({ sheets }: { sheets: LaneSheets }) {
  const { scale, width } = sheets;
  return (
    <div data-canvas-pages data-testid="canvas-print-pages">
      {sheets.sheets.map((sheet, index) => (
        <div key={index} data-canvas-page data-testid="canvas-print-page">
          <div
            className="relative origin-top-left"
            style={{
              width: SHEET_WIDTH / scale,
              height: SHEET_HEIGHT / scale,
              transform: `scale(${scale})`,
            }}
          >
            {sheet.headers.map((header) => (
              <p
                key={header.key}
                data-testid="canvas-print-lane"
                className="absolute left-0 truncate border-b border-line px-3 text-sm font-semibold leading-10 text-ink"
                style={{ top: header.top, width, height: LANE_HEADER_HEIGHT }}
              >
                {header.continued ? `${header.name} ${M.continued}` : header.name}
              </p>
            ))}
            {sheet.cards.map(({ key, item, left, top }) => (
              <div
                key={key}
                data-testid="canvas-print-card"
                className="absolute flex flex-col gap-1 overflow-hidden rounded-md border border-line bg-surface-raised p-2"
                style={{ left, top, width: NODE_WIDTH, height: NODE_HEIGHT }}
              >
                <ItemBadge type={item.Type} refLabel={item.Ref} />
                <p className="line-clamp-3 text-sm font-medium text-ink">{item.Title}</p>
                {item.Status ? (
                  <p className="mt-auto text-[10px] text-ink-muted">{item.Status}</p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
