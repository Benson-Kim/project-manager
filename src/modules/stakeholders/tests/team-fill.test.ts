import { describe, expect, it } from "vitest";
import { stakeholderFormSchema } from "../schemas/stakeholder-form";
import { createTeamFill, teamFillSubmits, type TeamFillHandlers } from "../team-choices";

type Answer = Awaited<ReturnType<TeamFillHandlers<string>["load"]>>;

function box() {
  const calls = new Map<number, { resolve: (a: Answer) => void; reject: (e: Error) => void }>();
  const state = { chosen: "", details: null as string | null, failure: null as string | null };
  const handlers: TeamFillHandlers<string> = {
    load: (personId) => new Promise((resolve, reject) => calls.set(personId, { resolve, reject })),
    filled: (chosen, details) => Object.assign(state, { chosen, details }),
    failed: (message) => void (state.failure = message),
  };
  const team = createTeamFill<string>();
  team.listen(handlers);
  const fill = team.choose;
  const submits = () => teamFillSubmits(state.chosen, state.details !== null);
  return { state, fill, submits, call: (id: number) => calls.get(id)! };
}

const personError = (personId: string) =>
  stakeholderFormSchema
    .safeParse({ personId })
    .error?.issues.some((issue) => issue.path[0] === "personId");

describe("filling a register entry from a team member", () => {
  it("submits no person a save accepts until their details are shown", async () => {
    const { state, fill, submits, call } = box();
    const pending = fill("7", "Ana");
    expect(personError(submits())).toBe(true);
    call(7).resolve({ ok: true, data: "Ana's details" });
    await pending;
    expect([submits(), state.details]).toEqual(["7", "Ana's details"]);
    expect(personError(submits())).toBe(false);
  });

  it("ignores the answer for an earlier choice", async () => {
    const { state, fill, submits, call } = box();
    const first = fill("7", "Ana");
    const second = fill("8", "Ben");
    call(8).resolve({ ok: true, data: "Ben's details" });
    call(7).resolve({ ok: true, data: "Ana's details" });
    await Promise.all([first, second]);
    expect([submits(), state.details]).toEqual(["8", "Ben's details"]);

    const third = fill("7", "Ana");
    await fill("", "");
    call(7).resolve({ ok: false, error: { message: "gone" } });
    await third;
    expect(state).toEqual({ chosen: "", details: null, failure: null });
  });

  it("empties the box and says why when the details cannot be had", async () => {
    for (const refuse of [false, true]) {
      const { state, fill, submits, call } = box();
      const pending = fill("7", "Ana");
      if (refuse) call(7).resolve({ ok: false, error: { message: "Not allowed" } });
      else call(7).reject(new Error("offline"));
      await pending;
      expect([submits(), state.details]).toEqual(["", null]);
      expect(state.failure).toContain(refuse ? "Not allowed" : "Ana");
    }
  });
});
