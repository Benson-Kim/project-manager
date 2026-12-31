import type { BoardScene } from "./scene";

/**
 * A picture on a board is its own stored file, and its element's `fileId` names it: the board that
 * holds it and the file. An element from another board, or one still uploading, has another id.
 */
export type PictureFile = { whiteboardId: number; fileAttachmentId: number };

type Element = Readonly<Record<string, unknown>>;

const FILE_ID = /^wb-([1-9]\d{0,9})-([1-9]\d{0,9})$/;

export const pictureFileId = ({ whiteboardId, fileAttachmentId }: PictureFile) =>
  `wb-${whiteboardId}-${fileAttachmentId}`;

export function readPictureFileId(fileId: unknown): PictureFile | null {
  const parts = typeof fileId === "string" ? FILE_ID.exec(fileId) : null;
  return parts && { whiteboardId: Number(parts[1]), fileAttachmentId: Number(parts[2]) };
}

export const isPicture = (element: Element) => element.type === "image";

export const heldBy = (whiteboardId: number, element: Element) =>
  readPictureFileId(element.fileId)?.whiteboardId === whiteboardId;

/** False for a picture whose file this board does not hold yet, so it cannot be saved. */
export const isStorable = (whiteboardId: number, element: Element) =>
  !isPicture(element) || heldBy(whiteboardId, element);

/** False only for a picture that has no file named yet. */
export const namesItsFile = (element: Element) => !isPicture(element) || Boolean(element.fileId);

export function pictureFileIds(elements: readonly Element[]): Set<string> {
  return new Set(
    elements.filter((each) => isPicture(each) && each.fileId).map((each) => String(each.fileId)),
  );
}

/** The scene with its pictures naming other files. */
export function withPictureFiles(scene: BoardScene, files: ReadonlyMap<string, string>) {
  const elements = scene.elements.map((element) => {
    const fileId = isPicture(element) ? files.get(String(element.fileId)) : undefined;
    return fileId ? { ...element, fileId } : element;
  });
  return { ...scene, elements };
}
