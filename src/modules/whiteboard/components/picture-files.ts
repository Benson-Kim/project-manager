import { downloadUrl } from "@/components/ui/attachments/upload-file";
import { pictureFileName, uploadPicture } from "@/components/ui/attachments/upload-picture";
import { acceptsExtension, PICTURE_ACCEPT_POLICY } from "@/lib/attachment-limits";
import { isSvg } from "@/lib/attachment-refusal";
import { extensionOf } from "@/lib/file-names";
import { whiteboard as M } from "@/lib/messages/diagrams";
import {
  isPicture,
  pictureFileId,
  pictureFileIds,
  readPictureFileId,
  withPictureFiles,
} from "../model/pictures";
import type { BoardScene } from "../model/scene";

/** Why a picture's bytes could not be moved. `permanent`: trying again cannot succeed. */
export class PictureError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** Stores a picture with the board and answers the id its element carries. */
export async function storePicture(whiteboardId: number, picture: Blob): Promise<string> {
  const given = picture instanceof File ? picture.name : "";
  const keepName = isSvg(given) || acceptsExtension(PICTURE_ACCEPT_POLICY, extensionOf(given));
  const name = keepName ? given : pictureFileName(picture.type);
  const sent = await uploadPicture("whiteboard", whiteboardId, name, picture);
  if (!sent.ok) throw new PictureError(sent.message, sent.permanent, sent.retryAfterSeconds);
  return pictureFileId({ whiteboardId, fileAttachmentId: sent.fileAttachmentId });
}

export async function fetchPicture(fileId: string): Promise<Blob> {
  const file = readPictureFileId(fileId);
  if (!file) throw new PictureError(M.pictureMissing, true);
  const response = await fetch(`${downloadUrl("whiteboard", file.fileAttachmentId)}&inline=1`);
  if (!response.ok) throw new PictureError(M.pictureMissing, response.status === 404);
  return response.blob();
}

export const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** The page may not fetch a data URL, so its bytes are read here. */
export function fromDataUrl(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "";
  try {
    const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), (each) => each.charCodeAt(0));
    return new Blob([bytes], { type });
  } catch {
    throw new PictureError(M.pictureMissing, true);
  }
}

/** Waits out the upload limit for as long as it takes; any other failure is thrown. */
async function storeWithinLimit(
  whiteboardId: number,
  picture: Blob,
  onWait: () => void,
): Promise<string> {
  for (;;) {
    try {
      return await storePicture(whiteboardId, picture);
    } catch (error) {
      const seconds = error instanceof PictureError ? error.retryAfterSeconds : undefined;
      if (!seconds) throw error;
      onWait();
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    }
  }
}

/** The picture's bytes, or null where its file is gone for good. */
async function fetchIfThere(fileId: string): Promise<Blob | null> {
  try {
    return await fetchPicture(fileId);
  } catch (error) {
    if (error instanceof PictureError && error.permanent) return null;
    throw error;
  }
}

/**
 * The scene for another board, with a copy of every picture stored there. `copies` keeps what is
 * stored, so trying again after a failure sends nothing twice. A picture whose file is gone is left
 * out, so it cannot keep the rest of the drawing from being saved.
 */
export async function copyPicturesTo(
  whiteboardId: number,
  scene: BoardScene,
  {
    held = () => null,
    copies = new Map(),
    onWait = () => {},
    onMissing = () => {},
  }: {
    held?: (fileId: string) => Blob | null;
    copies?: Map<string, string>;
    onWait?: (done: number, total: number) => void;
    onMissing?: () => void;
  } = {},
): Promise<BoardScene> {
  const fileIds = [...pictureFileIds(scene.elements)];
  const missing = new Set<string>();
  for (const [done, fileId] of fileIds.entries()) {
    if (copies.has(fileId)) continue;
    const picture = held(fileId) ?? (await fetchIfThere(fileId));
    if (!picture) {
      missing.add(fileId);
      continue;
    }
    const wait = () => onWait(done, fileIds.length);
    copies.set(fileId, await storeWithinLimit(whiteboardId, picture, wait));
  }
  if (missing.size > 0) onMissing();
  const elements = scene.elements.filter(
    (element) => !isPicture(element) || !missing.has(String(element.fileId)),
  );
  return withPictureFiles({ ...scene, elements }, copies);
}
