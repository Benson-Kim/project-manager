import type { PageBlock } from "../../schemas/page-layout";
import { shapeClass } from "../../spatial/page-model";
import type { BlockViews } from "./block-views";

/**
 * A page's blocks on paper (ADR-0084), for the print route and the print preview alike: the
 * pictures in the places they hold on screen, and the text between them. The controls — frames,
 * handles, crop and sticky notes — belong to the workspace and never print. The words come in as
 * nodes the server rendered, so the preview carries no sanitiser into the browser.
 */
export function PrintedBlocks({
  blocks,
  views,
}: {
  blocks: readonly PageBlock[];
  views: BlockViews;
}) {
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
            <div className="nsw-rich">{views[block.id] ?? null}</div>
          </div>
        ),
      )}
    </>
  );
}
