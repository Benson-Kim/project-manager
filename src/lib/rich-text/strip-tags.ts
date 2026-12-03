/**
 * The tag patterns below stop at a nested "<", which keeps them linear on a long
 * run of "<" but lets one pass leave a tag behind: "<scr<script>ipt>" loses its
 * inner "<script>" and what closes up reads as "<script>" again. Repeating the
 * pass clears it. Four is the bound, the same one the sanitiser uses, because
 * each pass costs a scan of the whole string and a document nested n deep would
 * otherwise want n of them.
 */
const MAX_PASSES = 4;

/**
 * Removes every match of `pattern` until the string stops changing, so a tag
 * assembled from the remains of another one goes too. `pattern` must be global
 * and must only ever shorten the string, or the pass count is all that ends this.
 */
export function stripRepeatedly(value: string, pattern: RegExp, replacement = ""): string {
  let current = value;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const next = current.replace(pattern, replacement);
    if (next === current) break;
    current = next;
  }
  return current;
}
