import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guardrail: no e2e spec asserts on an alert without saying which alert.
 *
 * Next's app router keeps a route announcer on every hydrated page. It is a
 * div with role="alert", built in a mount effect inside an open shadow root
 * that is appended to document.body (next/dist/client/components/
 * app-router-announcer.js). Playwright pierces open shadow DOM, so it is a
 * match for getByRole("alert") on every single page of the app. It also
 * carries height:1px;width:1px, so it has a bounding box and counts as
 * visible even while it holds no text.
 *
 * Two things follow, and the suite has been bitten by both:
 *
 *  - `page.getByRole("alert").first()` can be satisfied by the announcer
 *    alone. e2e/notes.spec.ts asserted that an empty notebook title raises an
 *    error, but that refusal arrives as a toast, and toasts carry no
 *    role="alert" — so the assertion only ever matched the announcer and
 *    checked nothing at all, on every run.
 *  - `page.getByRole("alert")` unqualified resolves to two elements the moment
 *    a real alert is on screen, and strict mode fails the run. The announcer
 *    is empty on a direct load and holds the page title after a client-side
 *    navigation, so which it is depends on how the run reached the page: stable
 *    within a run, different between runs, and so easily misread as a flake.
 *
 * The cure for both is the same: name the text, or scope to a container. A
 * spec that does neither is not testing what it claims to.
 */
const ALERT = /(?<receiver>[A-Za-z_$][\w$]*)\.getByRole\(\s*["']alert["']\s*\)/g;

/**
 * How far past the locator to look for a qualifier. Long enough for a
 * prettier-wrapped filter({ hasText: ... }) spanning several lines.
 */
const LOOKAHEAD = 240;

/**
 * A hasText that pins the alert to real words. A bare whitespace probe such as
 * /\S/ matches the announcer's own title text just as happily as the alert
 * under test, so it does not count as naming anything.
 */
const NAMES_TEXT = /\.filter\(\s*\{[^}]*hasText:\s*(?<text>[^,}]+)/;
const EMPTY_PROBE = /^\/\\[sS][+*]?\/[a-z]*$/;

/**
 * Uses that read alerts rather than assert on one. Collecting every alert's
 * text for a diagnostic dump is not a claim about any one of them.
 */
const READS = /^\s*\.(?:allTextContents|allInnerTexts|count)\(/;

/**
 * Specs exempt for now, and why. An entry must name a reason that will expire;
 * delete it when it does.
 */
const EXEMPT: Record<string, string> = {
  "responsibility-matrix.spec.ts":
    "line 358 still probes with /\\S/; the fix naming messages.errors.INTERNAL is in flight on the notes-and-planner branch, so remove this entry once that lands",
};

interface Offence {
  spec: string;
  line: number;
  text: string;
}

function offences(spec: string): Offence[] {
  const source = readFileSync(`e2e/${spec}`, "utf8");
  const found: Offence[] = [];
  for (const match of source.matchAll(ALERT)) {
    // Scoped to a container (form, panel, notes, theirs...) — already specific.
    if (match.groups?.receiver !== "page") continue;
    const after = source.slice(match.index + match[0].length, match.index + LOOKAHEAD);
    if (READS.test(after)) continue;
    const named = NAMES_TEXT.exec(after);
    if (named && !EMPTY_PROBE.test(named.groups?.text?.trim() ?? "")) continue;
    found.push({
      spec,
      line: source.slice(0, match.index).split("\n").length,
      text: source.split("\n")[source.slice(0, match.index).split("\n").length - 1].trim(),
    });
  }
  return found;
}

const specs = readdirSync("e2e")
  .filter((name) => name.endsWith(".spec.ts"))
  .filter((name) => !(name in EXEMPT));

describe("e2e alert assertions name what they are asserting", () => {
  it("has specs to read, and some of them do assert on alerts", () => {
    expect(specs.length).toBeGreaterThanOrEqual(30);
    // ALERT is global, so .test() would carry lastIndex between files: count matches instead.
    const withAlerts = specs.filter(
      (spec) => [...readFileSync(`e2e/${spec}`, "utf8").matchAll(ALERT)].length > 0,
    );
    expect(withAlerts.length).toBeGreaterThanOrEqual(10);
  });

  it("every exempt spec still exists, so the exemption cannot outlive its file", () => {
    const present = new Set(readdirSync("e2e"));
    for (const name of Object.keys(EXEMPT)) expect(present, name).toContain(name);
  });

  it.each(specs)("%s", (spec) => {
    const found = offences(spec);
    expect(
      found,
      found
        .map(
          (o) =>
            `e2e/${o.spec}:${o.line} asserts on page.getByRole("alert") without naming its text ` +
            `or scoping to a container, so Next's route announcer can satisfy or collide with it: ${o.text}`,
        )
        .join("\n"),
    ).toEqual([]);
  });
});
