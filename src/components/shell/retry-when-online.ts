/** Runs `retry` when the connection returns, until the returned function is called. */
export function retryWhenOnline(target: EventTarget, retry: () => void): () => void {
  target.addEventListener("online", retry);
  return () => target.removeEventListener("online", retry);
}

/** Counts returns of the connection, so one that comes while a save is still failing is not lost. */
export function onlineRetry(target: EventTarget) {
  let returns = 0;
  let seen = 0;
  const count = () => {
    returns++;
  };
  return {
    watch(): () => void {
      target.addEventListener("online", count);
      return () => target.removeEventListener("online", count);
    },
    attempted(): void {
      seen = returns;
    },
    afterFailure(retry: () => void): () => void {
      if (returns !== seen) {
        seen = returns;
        retry();
      }
      return retryWhenOnline(target, retry);
    },
  };
}
