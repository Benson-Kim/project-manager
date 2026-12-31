import { describe, expect, it } from "vitest";
import { approveQualityRecordInput } from "@/modules/governance/schemas/quality-benefits";
import { createDecisionFormSchema } from "@/modules/decisions/schemas/decision-form";
import { keyDeliverableFormSchema } from "@/modules/key-deliverables/schemas/key-deliverable-form";
import { parkingLotItemFormSchema } from "@/modules/parking-lot/schemas/parking-lot-item-form";
import {
  createMemberPick,
  memberChoices,
  type MemberPickHandlers,
  type PickChoice,
} from "../team-choices";

const ana = { personId: 7, name: "Ana Member" };
const ben = { personId: 8, name: "Ben Member" };
const [anaChoice, benChoice] = memberChoices([ana, ben]);
const old: PickChoice = { value: "3", label: "Old Person" };

/** A box and a form that keeps its value, as the state forms do, over an ensure the test answers. */
function box() {
  const answers = new Map<number, (result: unknown) => void>();
  const state = { form: old.value, shown: old.value, failure: null as string | null };
  const handlers: MemberPickHandlers = {
    ensure: (personId) =>
      new Promise((resolve) => answers.set(personId, resolve as (result: unknown) => void)),
    heard: (choice) => {
      state.form = choice?.value ?? "";
      state.shown = choice?.value ?? "";
    },
    made: (saved) => void (state.shown = saved.value),
    failed: (message) => void (state.failure = message),
  };
  const picks = createMemberPick();
  picks.listen(handlers);
  const answer = (personId: number, result: unknown) => answers.get(personId)!(result);
  return { state, picks, answer };
}

const savesAs = (value: string) => [
  approveQualityRecordInput.safeParse({ approverStakeholderId: Number(value) }),
  parkingLotItemFormSchema.safeParse({
    projectId: "1",
    parkingLotItem: "x",
    stakeholderId: value,
    status: "Open",
  }),
];

describe("picking a team member who is not a stakeholder yet", () => {
  it("holds a value no save accepts while the stakeholder is being made, then the new id", async () => {
    const { state, picks, answer } = box();
    const pending = picks.pick(anaChoice!, ana);
    expect(state.form).toBe(anaChoice!.value);
    expect(Number(state.form)).toBeNaN();
    for (const result of savesAs(state.form)) expect(result.success).toBe(false);
    answer(ana.personId, { stakeholderId: 41, name: "Ana Member" });
    await pending;
    expect(state).toEqual({ form: "41", shown: "41", failure: null });
  });

  it("does not put the old person back when the stakeholder cannot be made", async () => {
    for (const refusal of ["Not allowed", null]) {
      const { state, picks, answer } = box();
      const pending = picks.pick(anaChoice!, ana);
      answer(ana.personId, refusal);
      await pending;
      expect(state.form).toBe(anaChoice!.value);
      expect(state.shown).toBe(anaChoice!.value);
      expect(state.failure).toContain(refusal ?? "Ana Member");
    }
  });

  it("drops the answer for a pick that was replaced", async () => {
    const { state, picks, answer } = box();
    const first = picks.pick(anaChoice!, ana);
    const second = picks.pick(benChoice!, ben);
    answer(ben.personId, { stakeholderId: 52, name: "Ben Member" });
    answer(ana.personId, { stakeholderId: 41, name: "Ana Member" });
    await Promise.all([first, second]);
    expect(state.form).toBe("52");

    const third = picks.pick(anaChoice!, ana);
    await picks.pick(old, undefined);
    answer(ana.personId, "too late");
    await third;
    expect(state).toMatchObject({ form: old.value, failure: null });
  });

  it("is refused by the hidden-input lists as well", () => {
    for (const schema of [createDecisionFormSchema, keyDeliverableFormSchema]) {
      const name =
        schema === createDecisionFormSchema ? "consultedStakeholderIds[]" : "assigneeIds[]";
      const result = schema.safeParse({ [name]: [anaChoice!.value] });
      expect(result.error?.issues.some((issue) => issue.path[0] === name)).toBe(true);
    }
  });
});
