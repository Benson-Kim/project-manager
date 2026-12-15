import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../components/use-people", () => ({
  usePeople: () => ({ people: null, failed: false }),
}));
vi.mock("../actions", () => ({ createPersonAction: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/ui/announcer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));

import { PersonPicker } from "../components/person-picker";

const render = (props: Record<string, unknown>) =>
  renderToStaticMarkup(
    createElement(PersonPicker, { personIdName: "ownerPersonId", textName: "owner", ...props }),
  );

const inputs = (html: string) =>
  [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => ({
    name: /\bname="([^"]*)"/.exec(tag)?.[1] ?? null,
    value: /\bvalue="([^"]*)"/.exec(tag)?.[1] ?? "",
    readOnly: /\breadOnly=""|\breadonly=""/i.test(tag),
  }));

/** What the browser would submit: every named input, the way FormData collects them. */
const submitted = (html: string) =>
  Object.fromEntries(
    inputs(html)
      .filter((i) => i.name !== null)
      .map((i) => [i.name, i.value]),
  );

describe("person picker while the directory loads", () => {
  it("shows the linked person's name, read-only", () => {
    const html = render({
      defaultPersonId: 12,
      defaultPersonName: "Ada Lovelace",
      defaultText: null,
    });
    const shown = inputs(html).find((i) => i.name === null);
    expect(shown?.value).toBe("Ada Lovelace");
    expect(shown?.readOnly).toBe(true);
  });

  it("submits the link unchanged and no typed name", () => {
    const html = render({
      defaultPersonId: 12,
      defaultPersonName: "Ada Lovelace",
      defaultText: null,
    });
    expect(submitted(html)).toEqual({ ownerPersonId: "12", owner: "" });
  });

  it("keeps an unlinked typed name editable and submits it with no link", () => {
    const html = render({ defaultPersonId: null, defaultText: "A visitor" });
    expect(submitted(html)).toEqual({ ownerPersonId: "", owner: "A visitor" });
    expect(inputs(html).find((i) => i.name === "owner")?.readOnly).toBe(false);
  });
});
