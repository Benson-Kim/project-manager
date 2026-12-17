import type { PageBlock } from "../../schemas/page-layout";
import { PageMarks } from "@/components/ui/markup/page-marks";
import { marksBottom, PAGE_COLUMN } from "@/lib/markup/page-marks";
import type { MarkupShape } from "@/lib/markup/schema";
import { imageStyle, shapeClass } from "../../notebook/page-model";
import type { BlockViews } from "./block-views";

/**
 * A page's blocks on paper (ADR-0084), for the print route and the print preview alike: the
 * pictures in the places they hold on screen, and the text between them. The controls — frames,
 * handles, crop and sticky notes — belong to the workspace and never print. The words come in as
 * nodes the server rendered, so the preview carries no sanitiser into the browser.
 *
 * A page with shapes or pictures placed freely on it (ADR-0095) is laid out at its full width and
 * made to fit the paper (`width`, its column in pixels) as a whole, so each stays by its words.
 */
export function PrintedBlocks({
  blocks,
  views,
  marks = [],
  width = PAGE_COLUMN,
}: {
  blocks: readonly PageBlock[];
  views: BlockViews;
  marks?: readonly MarkupShape[];
  width?: number;
}) {
  if (marks.length > 0)
    return (
      <div
        className="relative space-y-6"
        style={{
          width: PAGE_COLUMN,
          minHeight: marksBottom(marks),
          zoom: width / PAGE_COLUMN,
          breakInside: "auto",
        }}
      >
        {blocks.map((block) => (
          <PlacedBlock key={block.id} block={block} views={views} />
        ))}
        <PageMarks marks={marks} />
      </div>
    );
  return (
    <>
      {blocks.map((block) =>
        block.type === "bento" ? (
          <div key={block.id} className="my-4 grid grid-cols-2 gap-3">
            {block.images.map((image) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={image.id}
                src={image.src}
                alt={image.title}
                className={`h-44 w-full object-cover ${shapeClass(image.shape)}`}
              />
            ))}
          </div>
        ) : (
          <div key={block.id} className="mb-4">
            {block.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={block.image.src}
                alt={block.image.title}
                className={`mx-auto my-3 w-2/3 ${shapeClass(block.image.shape)}`}
              />
            ) : null}
            <div className="nb-rich">{views[block.id] ?? null}</div>
          </div>
        ),
      )}
    </>
  );
}

/** A block laid out as the page on screen lays it out. */
function PlacedBlock({ block, views }: { block: PageBlock; views: BlockViews }) {
  if (block.type === "bento")
    return (
      <div className="my-6 flex" style={{ height: block.height, gap: block.gap }}>
        {block.images.map((image, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={image.id}
            src={image.src}
            alt={image.title}
            className={`h-full min-w-0 object-cover ${shapeClass(image.shape)}`}
            style={{ flex: `${block.ratios[i] ?? 50} 1 0` }}
          />
        ))}
      </div>
    );
  const placement = block.image ? imageStyle(block.image) : null;
  return (
    <section>
      {block.image && placement ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={block.image.src}
          alt={block.image.title}
          className={`block ${placement.spacing} ${shapeClass(block.image.shape)}`}
          style={placement.style}
        />
      ) : null}
      <div className="nb-rich">{views[block.id] ?? null}</div>
    </section>
  );
}
