import { describe, expect, it } from "vitest";
import { memberChoices, memberOf, withMade } from "../team-choices";

const team = [{ personId: 4, name: "Peter Otieno" }];

describe("team member choices", () => {
  it("says in the option itself that the person is from the project team", () => {
    expect(memberChoices(team)).toEqual([
      { value: "member:4", label: "Peter Otieno (project team)" },
    ]);
  });

  it("tells a member from a stakeholder with the same number", () => {
    expect(memberOf(team, "member:4")).toEqual(team[0]);
    expect(memberOf(team, "4")).toBeUndefined();
  });

  it("adds those made since the page loaded once", () => {
    const a = { stakeholderId: 1, name: "A" };
    const b = { stakeholderId: 2, name: "B" };
    expect(withMade([a], [a, b])).toEqual([a, b]);
  });
});
