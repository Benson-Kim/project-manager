import type { ActionResult } from "@/lib/action";
import { firstError } from "@/lib/action-error";
import type { WbsData } from "../schemas/key-deliverable";
import type { WbsItem } from "../schemas/wbs";

export { firstError };

/** One change for the editor's save queue: shown at once, saved in order behind the others. */
export interface QueuedChange<T extends WbsData> {
  kind?: "add" | "change";
  /** Shows the change before the server confirms it. */
  apply?: (items: WbsItem[]) => WbsItem[];
  /** Null when the change no longer applies (its item is gone). */
  send: (current: WbsItem[]) => Promise<ActionResult<T>> | null;
  done?: (data: T, items: WbsItem[]) => void;
  /** The server refused it, or it no longer applied. */
  failed?: () => void;
  /** Words the person typed, offered back as a copy when the change is refused. */
  typedText?: string;
}

export type Enqueue = <T extends WbsData>(change: QueuedChange<T>) => void;

/** Queues a change and answers whether it was saved. */
export function answerOf<T extends WbsData>(
  enqueue: Enqueue,
  change: QueuedChange<T>,
): Promise<boolean> {
  return new Promise((resolve) =>
    enqueue({
      ...change,
      done: (data, items) => {
        change.done?.(data, items);
        resolve(true);
      },
      failed: () => {
        change.failed?.();
        resolve(false);
      },
    }),
  );
}
