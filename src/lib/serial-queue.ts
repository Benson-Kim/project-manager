export interface SerialQueue {
  /** True while a task is actively running. */
  isBusy: () => boolean;
  /** Enqueue an async task; guarantees serialized FIFO execution and always releases on throw. */
  run: <R>(task: () => Promise<R>) => Promise<R>;
}

/**
 * Pure serialized async queue: ensures only one mutation runs at a time and
 * guarantees the queue never deadlocks when an operation throws an unexpected error.
 */
export function createSerialQueue(): SerialQueue {
  let busy = false;
  const waiters: (() => void)[] = [];

  const release = () => {
    const next = waiters.shift();
    if (next) next();
    else busy = false;
  };

  return {
    isBusy: () => busy,
    async run<R>(task: () => Promise<R>): Promise<R> {
      if (busy) {
        await new Promise<void>((resolve) => waiters.push(resolve));
      } else {
        busy = true;
      }
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}
