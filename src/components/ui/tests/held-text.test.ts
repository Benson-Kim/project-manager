import { describe, expect, it } from "vitest";
import { anyHeldText, holdText } from "../form/held-text";

describe("held text", () => {
  it("is held until every holder has let go, each only once", () => {
    const first = holdText();
    const second = holdText();
    first();
    first();
    expect(anyHeldText()).toBe(true);
    second();
    expect(anyHeldText()).toBe(false);
  });
});
