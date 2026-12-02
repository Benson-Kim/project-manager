const CODE = /^[a-z][a-z0-9-]{0,31}$/;

export type RefusalLog = (area: string, reason: string) => void;

/**
 * One warning per kind of refusal, naming only the area and a reason code.
 * A path, a note's text or a request value is never part of the line, and a
 * burst of the same refusal cannot fill the log.
 */
export function createRefusalLog(
  write: (line: string) => void,
  now: () => number = Date.now,
  windowMs = 60_000,
): RefusalLog {
  const seen = new Map<string, { at: number; held: number }>();
  return (area, reason) => {
    const where = CODE.test(area) ? area : "other";
    const why = CODE.test(reason) ? reason : "other";
    const key = `${where}/${why}`;
    const at = now();
    const entry = seen.get(key);
    if (entry && at - entry.at < windowMs) {
      entry.held += 1;
      return;
    }
    seen.set(key, { at, held: 0 });
    const held = entry?.held ?? 0;
    write(`[${where}] refused: ${why}${held > 0 ? ` (${held} more since the last line)` : ""}`);
  };
}

export const logRefusal: RefusalLog = createRefusalLog((line) => console.warn(line));
