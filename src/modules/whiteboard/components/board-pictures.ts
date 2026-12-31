import type { BinaryFileData } from "@excalidraw/excalidraw/types";
import { whiteboard as M } from "@/lib/messages/diagrams";
import { heldBy, isPicture } from "../model/pictures";
import type { SceneElement } from "./excalidraw-scene";
import { fetchPicture, fromDataUrl, PictureError, storePicture, toDataUrl } from "./picture-files";

const FIRST_PAUSE_MS = 2_000;
export const LONGEST_PAUSE_MS = 60_000;
/** Pictures due together are asked for this far apart. */
const RETRY_SPACING_MS = 1_000;
/** How long the editor has to take back a picture it refused before it counts as a stray copy. */
const STRAY_GRACE_MS = 1_000;

const pauseAfter = (failures: number) =>
  Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** (failures - 1));

/** What the pictures need from the editor and the page around it. */
export type PictureEditor = {
  elements: () => readonly SceneElement[];
  files: () => Readonly<Record<string, { readonly dataURL: string } | undefined>>;
  addFile: (file: BinaryFileData) => void;
  /** Width over height of the picture in these bytes. */
  aspect: (dataUrl: string) => Promise<number>;
  replace: (elements: readonly SceneElement[]) => void;
  /** Sends the drawing as it now is to be saved. */
  report: () => void;
  /** Records an undo step for a newly placed picture. */
  capture?: (elementId: string) => void;
  /** Whether a picture on the board is still to be stored. */
  unsaved: (value: boolean) => void;
  /** Whether a picture is being sent at this moment. */
  adding: (value: boolean) => void;
};

/** A new picture on its way to storage. */
type Upload = {
  /** The element the editor was given, which it goes on changing even once it has been replaced. */
  original: SceneElement | null;
  fileId: string | null;
  failed: boolean;
  /** Width over height, once the picture is stored. */
  ratio?: number;
};

const awaitsFile = (element: SceneElement) =>
  !element.isDeleted && isPicture(element) && !element.fileId;

/** The element at the picture's own shape, if it is still the square placeholder. */
function widened(element: SceneElement, ratio = 1): SceneElement {
  const height = Number(element.height);
  if (ratio === 1 || !(height > 0) || element.width !== element.height) return element;
  const width = height * ratio;
  return { ...element, width, x: Number(element.x) + (height - width) / 2 };
}

/**
 * Keeps the open board and its stored pictures in step: a new picture is stored as it is put on, one
 * drawn on another screen is fetched, and one from another board or a file is stored with this one.
 */
export class BoardPictures {
  private readonly uploads = new Set<Upload>();
  /** The upload behind each element put on without a file, for when the element is replaced. */
  private readonly claims = new Map<string, Upload>();
  private readonly strays = new Map<string, number>();
  private strayTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly loading = new Set<string>();
  private readonly failedLoads = new Map<
    string,
    { failures: number; retryAt: number; gone: boolean }
  >();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private toldMissing = false;
  private readonly toStore = new Set<string>();
  private readonly stored = new Map<string, string>();
  private storing = false;
  private endPause: (() => void) | null = null;
  private toldWaiting = false;
  private closed = false;
  private shownUnsaved = false;
  private shownAdding = false;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly whiteboardId: number,
    private readonly editor: PictureEditor,
    private readonly canEdit: () => boolean,
    private readonly onProblem: (message: string) => void,
  ) {}

  /**
   * Stores a picture just put on the board. The editor is given the original under the new id before
   * it learns the id, so it keeps those bytes and does not shrink its own copy.
   */
  async keep(picture: Blob): Promise<string> {
    if (!this.canEdit()) throw new Error(M.readOnly);
    const upload = this.claimNewElement();
    const elementId = upload.original?.id;
    if (elementId) {
      // Excalidraw inserts pasted and dropped pictures without recording a history step, so undoing
      // a later shape would otherwise remove the picture too.
      setTimeout(() => {
        if (!this.closed && !upload.failed) this.editor.capture?.(elementId);
      });
    }
    this.changed();
    try {
      const dataUrl = await toDataUrl(picture);
      const fileId = await storePicture(this.whiteboardId, picture);
      this.show(fileId, picture.type, dataUrl);
      upload.fileId = fileId;
      // The editor puts the id on its element as soon as this returns: only then is it reported.
      setTimeout(() => {
        this.inserted(upload);
        void this.shape(upload, dataUrl);
      });
      return fileId;
    } catch (error) {
      upload.failed = true;
      this.inserted(upload);
      if (!(error instanceof PictureError) || error.permanent) throw error;
      throw new PictureError(M.pictureNotAdded(error.message), false);
    }
  }

  sync(): void {
    this.repair();
    for (const element of this.editor.elements()) {
      if (element.isDeleted || !isPicture(element) || !element.fileId) continue;
      const fileId = String(element.fileId);
      if (heldBy(this.whiteboardId, element)) this.loadIfDue(fileId);
      else if (!this.canEdit()) continue;
      else if (this.stored.has(fileId)) this.point(fileId);
      else this.toStore.add(fileId);
    }
    void this.storeWaiting();
    this.scheduleRetry();
    this.changed();
  }

  /** The bytes the editor has for a picture. */
  held(fileId: string): Blob | null {
    const file = this.editor.files()[fileId];
    return file ? fromDataUrl(file.dataURL) : null;
  }

  /** No transfer is under way. A picture waiting to be tried again is not waited for. */
  settled(): Promise<void> {
    if (!this.busy()) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  open(): void {
    this.closed = false;
    this.sync();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.strayTimer);
    this.endPause?.();
    this.changed();
  }

  private busy(): boolean {
    return this.uploads.size > 0 || this.loading.size > 0 || (this.storing && !this.endPause);
  }

  private changed(): void {
    const unsaved =
      !this.closed &&
      (this.uploads.size > 0 || [...this.toStore].some((fileId) => this.wanted(fileId)));
    if (unsaved !== this.shownUnsaved) {
      this.shownUnsaved = unsaved;
      this.editor.unsaved(unsaved);
    }
    const adding = !this.closed && (this.uploads.size > 0 || (this.storing && !this.endPause));
    if (adding !== this.shownAdding) {
      this.shownAdding = adding;
      this.editor.adding(adding);
    }
    if (!this.busy()) for (const resume of this.waiting.splice(0)) resume();
  }

  /**
   * The editor puts a new picture on the board and asks for its id in one go, so the newest element
   * without a file that no upload has yet is the one being stored.
   */
  private claimNewElement(): Upload {
    const element = this.editor
      .elements()
      .findLast((each) => awaitsFile(each) && !this.claims.has(each.id));
    const upload: Upload = { original: element ?? null, fileId: null, failed: false };
    if (element) this.claims.set(element.id, upload);
    this.uploads.add(upload);
    return upload;
  }

  private inserted(upload: Upload): void {
    this.uploads.delete(upload);
    if (!this.closed) {
      this.repair();
      this.editor.report();
    }
    this.changed();
  }

  /**
   * Names the stored file on a live element that lost it or never got it: an undo step, a new style,
   * a duplicate. A deleted element is left as it is.
   */
  private repair(): void {
    if (!this.canEdit()) return;
    clearTimeout(this.strayTimer);
    let changed = false;
    let dropped = false;
    const elements = this.editor.elements().map((element) => {
      if (!awaitsFile(element)) return element;
      const next = this.repaired(element);
      if (next === element) return element;
      changed = true;
      dropped ||= !this.claims.has(element.id);
      return { ...next, version: element.version + 1 };
    });
    if (changed) this.editor.replace(elements);
    if (dropped) this.onProblem(M.pictureCopyRemoved);
  }

  private repaired(element: SceneElement): SceneElement {
    let upload = this.claims.get(element.id);
    if (!upload && this.uploads.size === 1) {
      [upload] = this.uploads;
      this.claims.set(element.id, upload!);
    }
    if (!upload) return this.isStray(element.id) ? { ...element, isDeleted: true } : element;
    // The editor still has its own object in hand, and names or removes that one itself.
    if (element === upload.original && (upload.failed || this.uploads.has(upload))) return element;
    if (upload.failed) return { ...element, isDeleted: true };
    return upload.fileId ? widened({ ...element, fileId: upload.fileId }, upload.ratio) : element;
  }

  private isStray(id: string): boolean {
    const since = this.strays.get(id) ?? Date.now();
    this.strays.set(id, since);
    const left = since + STRAY_GRACE_MS - Date.now();
    if (left <= 0) return true;
    this.strayTimer = setTimeout(() => !this.closed && this.sync(), left);
    return false;
  }

  /** A replaced element misses the size the editor gives its own object once the picture is in. */
  private async shape(upload: Upload, dataUrl: string): Promise<void> {
    if (upload.failed) return;
    upload.ratio = await this.editor.aspect(dataUrl).catch(() => undefined);
    if (this.closed) return;
    let changed = false;
    const elements = this.editor.elements().map((element) => {
      const mine = this.claims.get(element.id) === upload && element !== upload.original;
      if (!mine || element.isDeleted) return element;
      const next = widened(element, upload.ratio);
      if (next === element) return element;
      changed = true;
      return { ...next, version: element.version + 1 };
    });
    if (!changed) return;
    this.editor.replace(elements);
    this.editor.report();
  }

  private loadIfDue(fileId: string): void {
    if (this.editor.files()[fileId]) return void this.failedLoads.delete(fileId);
    if (this.loading.has(fileId)) return;
    if (Date.now() < (this.failedLoads.get(fileId)?.retryAt ?? 0)) return;
    void this.load(fileId);
  }

  private async load(fileId: string): Promise<void> {
    this.loading.add(fileId);
    try {
      const blob = await fetchPicture(fileId);
      this.show(fileId, blob.type, await toDataUrl(blob));
      this.failedLoads.delete(fileId);
      if (this.failedLoads.size === 0) this.toldMissing = false;
    } catch (error) {
      const failures = (this.failedLoads.get(fileId)?.failures ?? 0) + 1;
      const gone = error instanceof PictureError && error.permanent;
      const pause = gone ? LONGEST_PAUSE_MS : pauseAfter(failures);
      this.failedLoads.set(fileId, { failures, retryAt: Date.now() + pause, gone });
      this.tellMissing();
    } finally {
      this.loading.delete(fileId);
      this.scheduleRetry();
      this.changed();
    }
  }

  /** Once for all of them, and again only after every failed picture has loaded. */
  private tellMissing(): void {
    if (!this.toldMissing) this.onProblem(M.pictureMissing);
    this.toldMissing = true;
  }

  /**
   * One timer for the failed load due first, so it is tried again with nothing drawn. A file that is
   * not there is not polled: only a later change to the board asks for it.
   */
  private scheduleRetry(): void {
    clearTimeout(this.retryTimer);
    if (this.closed) return;
    const [next] = [...this.failedLoads]
      .filter(([fileId, failed]) => !failed.gone && !this.loading.has(fileId) && this.shows(fileId))
      .sort(([, a], [, b]) => a.retryAt - b.retryAt);
    if (!next) return;
    const [fileId, { retryAt }] = next;
    this.retryTimer = setTimeout(
      () => {
        if (this.shows(fileId)) this.loadIfDue(fileId);
        this.scheduleRetry();
      },
      Math.max(RETRY_SPACING_MS, retryAt - Date.now()),
    );
  }

  private shows(fileId: string): boolean {
    return this.editor
      .elements()
      .some((each) => !each.isDeleted && isPicture(each) && each.fileId === fileId);
  }

  private wanted(fileId: string): boolean {
    return !this.closed && this.canEdit() && this.shows(fileId);
  }

  /** One at a time, as uploads are limited by the minute. */
  private async storeWaiting(): Promise<void> {
    if (this.storing || this.toStore.size === 0) return;
    this.storing = true;
    let failures = 0;
    for (const fileId of this.toStore) {
      while (this.wanted(fileId)) {
        try {
          await this.adopt(fileId);
          failures = 0;
          this.toldWaiting = false;
          break;
        } catch (error) {
          const reason = error instanceof Error ? error.message : M.pictureMissing;
          if (error instanceof PictureError && error.permanent) {
            this.change(fileId, { isDeleted: true });
            if (reason === M.pictureMissing) this.tellMissing();
            else this.onProblem(reason);
            break;
          }
          if (!this.toldWaiting) this.onProblem(M.pictureWaiting(reason));
          this.toldWaiting = true;
          failures += 1;
          await this.pause(pauseAfter(failures));
        }
      }
      this.toStore.delete(fileId);
      this.changed();
    }
    this.storing = false;
    this.changed();
  }

  private pause(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        clearTimeout(timer);
        this.endPause = null;
        this.changed();
        resolve();
      };
      const timer = setTimeout(end, milliseconds);
      this.endPause = end;
      this.changed();
    });
  }

  private async adopt(fileId: string): Promise<void> {
    const held = this.editor.files()[fileId];
    const picture = held ? fromDataUrl(held.dataURL) : await fetchPicture(fileId);
    const next = await storePicture(this.whiteboardId, picture);
    if (this.closed) return;
    this.show(next, picture.type, held?.dataURL ?? (await toDataUrl(picture)));
    this.stored.set(fileId, next);
    this.point(fileId);
    this.editor.report();
  }

  private show(fileId: string, mimeType: string, dataURL: string): void {
    const now = Date.now();
    this.editor.addFile({
      id: fileId,
      mimeType,
      dataURL,
      created: now,
      lastRetrieved: now,
    } as BinaryFileData);
  }

  private point(fileId: string): void {
    this.change(fileId, { fileId: this.stored.get(fileId) });
  }

  private change(fileId: string, fields: Readonly<Record<string, unknown>>): void {
    this.editor.replace(
      this.editor
        .elements()
        .map((element) =>
          isPicture(element) && element.fileId === fileId
            ? { ...element, ...fields, version: element.version + 1 }
            : element,
        ),
    );
  }
}
