import { describe, expect, it } from "vitest";
import "@/lib/rich-text/sanitize";
import { messages } from "@/lib/messages";
import {
  dailyActivityFormSchema,
  dailyActivityFormValues,
  updateDailyActivityFormSchema,
} from "../schemas/daily-activity-form";

/**
 * Daily Activity form contract ): FormData strings → repository input shape.
 * Covers date coercion, int coercion, vocab validation, optional → null transforms.
 */

const minimal = { projectId: "3" };

describe("dailyActivityFormSchema", () => {
  it("parses a minimal form — all optional fields become null", () => {
    const parsed = dailyActivityFormSchema.parse(minimal);
    expect(parsed.projectId).toBe(3);
    expect(parsed.task).toBeNull();
    expect(parsed.requester).toBeNull();
    expect(parsed.activityStatusId).toBeNull();
    expect(parsed.progress).toBeNull();
    expect(parsed.timeSpent).toBeNull();
    expect(parsed.taskType).toBeNull();
    expect(parsed.contactMethod).toBeNull();
  });

  it("coerces a valid YYYY-MM-DD requestDate to a Date", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, requestDate: "2024-06-15" });
    expect(parsed.requestDate).toBeInstanceOf(Date);
    expect(parsed.requestDate?.toISOString().slice(0, 10)).toBe("2024-06-15");
  });

  it("rejects an invalid requestDate", () => {
    const result = dailyActivityFormSchema.safeParse({ ...minimal, requestDate: "not-a-date" });
    expect(result.success).toBe(false);
  });

  it("coerces empty-string requestDate to null", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, requestDate: "" });
    expect(parsed.requestDate).toBeNull();
  });

  it("coerces a valid timeSpent string to a number", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, timeSpent: "3" });
    expect(parsed.timeSpent).toBe(3);
  });

  it("rejects timeSpent out of range", () => {
    const result = dailyActivityFormSchema.safeParse({ ...minimal, timeSpent: "10000" });
    expect(result.success).toBe(false);
  });

  it("coerces empty timeSpent to null", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, timeSpent: "" });
    expect(parsed.timeSpent).toBeNull();
  });

  it("takes hours to the hundredth and refuses a third decimal, a sign or words", () => {
    expect(dailyActivityFormSchema.parse({ ...minimal, timeSpent: "1.25" }).timeSpent).toBe(1.25);
    expect(dailyActivityFormSchema.parse({ ...minimal, timeSpent: "9999.99" }).timeSpent).toBe(
      9999.99,
    );
    for (const bad of ["1.255", "-1", "1e2", "two", "10000"]) {
      const result = dailyActivityFormSchema.safeParse({ ...minimal, timeSpent: bad });
      expect(result.success, bad).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(messages.financialControl.time.invalidHours);
    }
  });

  it("reads the links, the billable box and the rate", () => {
    const parsed = dailyActivityFormSchema.parse({
      ...minimal,
      keyDeliverableId: "41",
      boardCardId: "",
      financialLineId: "8",
      isBillable: "on",
      hourlyRateSnapshot: "95.5",
    });
    expect(parsed).toMatchObject({
      keyDeliverableId: 41,
      boardCardId: null,
      financialLineId: 8,
      isBillable: true,
      hourlyRateSnapshot: 95.5,
    });
    expect(dailyActivityFormSchema.parse(minimal).isBillable).toBe(false);
    expect(dailyActivityFormSchema.safeParse({ ...minimal, keyDeliverableId: "-3" }).success).toBe(
      false,
    );
    expect(
      dailyActivityFormSchema.safeParse({ ...minimal, hourlyRateSnapshot: "1.001" }).success,
    ).toBe(false);
  });

  it("sends a saved activity's time fields back unchanged from a cell edit", () => {
    const values = dailyActivityFormValues({
      DailyActivityId: 10,
      ProjectId: 3,
      ActivityStatusId: null,
      ActivityStatus: null,
      Requester: null,
      Task: null,
      MyActivity: null,
      ActivityDate: null,
      Comments: null,
      RequestDate: null,
      Status: null,
      CompleteDate: null,
      ContactMethod: null,
      TimeSpent: 1.5,
      AssignedTo: null,
      TaskType: null,
      Progress: null,
      KeyDeliverableId: 41,
      BoardCardId: null,
      FinancialLineId: 8,
      IsBillable: true,
      HourlyRateSnapshot: 120,
      CreatedAtUtc: new Date("2025-06-01T00:00:00Z"),
      UpdatedAtUtc: null,
      RowVer: 88,
    });
    expect(values).toMatchObject({
      timeSpent: "1.5",
      keyDeliverableId: "41",
      boardCardId: "",
      financialLineId: "8",
      isBillable: "on",
      hourlyRateSnapshot: "120",
    });
    expect(updateDailyActivityFormSchema.parse(values)).toMatchObject({
      timeSpent: 1.5,
      keyDeliverableId: 41,
      financialLineId: 8,
      isBillable: true,
      hourlyRateSnapshot: 120,
    });
  });

  it("coerces a valid progress to a number", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, progress: "75" });
    expect(parsed.progress).toBe(75);
  });

  it("rejects progress > 100", () => {
    const result = dailyActivityFormSchema.safeParse({ ...minimal, progress: "101" });
    expect(result.success).toBe(false);
  });

  it("accepts a valid taskType", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, taskType: "Technical" });
    expect(parsed.taskType).toBe("Technical");
  });

  it("leaves the taskType list check to the proc (managed list, ADR-0022)", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, taskType: "Hacking" });
    expect(parsed.taskType).toBe("Hacking");
  });

  it("rejects a taskType longer than a list label", () => {
    const result = dailyActivityFormSchema.safeParse({ ...minimal, taskType: "x".repeat(51) });
    expect(result.success).toBe(false);
  });

  it("coerces empty taskType to null", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, taskType: "" });
    expect(parsed.taskType).toBeNull();
  });

  it("accepts a valid contactMethod", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, contactMethod: "Email" });
    expect(parsed.contactMethod).toBe("Email");
  });

  it("coerces activityStatusId from string to number", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, activityStatusId: "2" });
    expect(parsed.activityStatusId).toBe(2);
  });

  it("coerces empty activityStatusId to null", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, activityStatusId: "" });
    expect(parsed.activityStatusId).toBeNull();
  });

  it("trims and preserves task text", () => {
    const parsed = dailyActivityFormSchema.parse({ ...minimal, task: "  Write tests  " });
    expect(parsed.task).toBe("Write tests");
  });
});

describe("updateDailyActivityFormSchema", () => {
  it("coerces dailyActivityId and rowVer from FormData strings", () => {
    const parsed = updateDailyActivityFormSchema.parse({
      ...minimal,
      dailyActivityId: "7",
      rowVer: "100",
    });
    expect(parsed.dailyActivityId).toBe(7);
    expect(parsed.rowVer).toBe(100);
  });
});

describe("activity dates in order", () => {
  const update = { ...minimal, dailyActivityId: "1", rowVer: "1" };

  it("lets an activity saved with inverted dates be edited while they stay as stored", () => {
    const legacy = {
      ...update,
      requestDate: "2026-03-10",
      completeDate: "2026-03-01",
      requestDateWas: "2026-03-10",
      completeDateWas: "2026-03-01",
    };
    expect(updateDailyActivityFormSchema.safeParse({ ...legacy, task: "Call back" }).success).toBe(
      true,
    );
    expect(
      updateDailyActivityFormSchema.safeParse({ ...legacy, completeDate: "2026-03-02" }).success,
    ).toBe(false);
  });

  it.each([
    ["create", dailyActivityFormSchema, minimal],
    ["update", updateDailyActivityFormSchema, update],
  ] as const)("%s rejects a complete date before the request date", (_, schema, values) => {
    const result = schema.safeParse({
      ...values,
      requestDate: "2026-05-20",
      completeDate: "2026-05-19",
    });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ["completeDate"],
        message: "Complete date can't be before request date.",
      }),
    ]);
  });
});
