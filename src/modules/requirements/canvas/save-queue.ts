const ignore = () => undefined;

/**
 * Runs saves one after another in the order they were asked for. A card that has just been added is
 * only a row once its add has finished, so a move of it must wait for that add; a failed save never
 * holds up the ones behind it.
 */
export function saveQueue() {
  let tail: Promise<void> = Promise.resolve();
  return <T>(save: () => Promise<T>): Promise<T> => {
    const run = tail.then(save);
    tail = run.then(ignore, ignore);
    return run;
  };
}
