import { describe, expect, it } from "vitest";
import "@/lib/rich-text/sanitize";
import {
  assumptionConstraintFormValues,
  updateAssumptionConstraintFormSchema,
} from "@/modules/assumptions-constraints/schemas/assumption-constraint-form";
import {
  dailyActivityFormValues,
  updateDailyActivityFormSchema,
} from "@/modules/daily-activities/schemas/daily-activity-form";
import {
  deliverableFormValues,
  updateKeyDeliverableFormSchema,
} from "@/modules/key-deliverables/schemas/key-deliverable-form";
import {
  keywordFormValues,
  updateKeywordFormSchema,
} from "@/modules/keywords/schemas/keyword-form";
import {
  meetingFormValues,
  updateMeetingFormSchema,
} from "@/modules/meetings/schemas/meeting-form";
import {
  objectiveFormValues,
  updateObjectiveFormSchema,
} from "@/modules/objectives/schemas/objective-form";
import {
  parkingLotItemFormValues,
  updateParkingLotItemFormSchema,
} from "@/modules/parking-lot/schemas/parking-lot-item-form";
import {
  projectFormValues,
  updateProjectFormSchema,
} from "@/modules/projects/schemas/project-form";
import {
  questionAnswerFormValues,
  updateQuestionAnswerFormSchema,
} from "@/modules/questions-answers/schemas/question-answer-form";
import {
  riskIssueFormValues,
  updateRiskIssueFormSchema,
} from "@/modules/risks-issues/schemas/risk-issue-form";
import {
  stakeholderFormValues,
  updateStakeholderFormSchema,
} from "@/modules/stakeholders/schemas/stakeholder-form";
import {
  supplierFormValues,
  updateSupplierFormSchema,
} from "@/modules/suppliers/schemas/supplier-form";
import {
  todoItemFormValues,
  updateTodoItemFormSchema,
} from "@/modules/todo-items/schemas/todo-item-form";

/**
 * Datasheet contract (ADR-0023): a cell edit sends the row's form values with
 * one field replaced to the module's update action. So for every module the
 * row → form values → update form schema round trip must keep the record as
 * it is — a cell edit must never clear or change another field.
 */
const created = new Date("2026-10-01T00:00:00Z");
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const audit = { CreatedAtUtc: created, UpdatedAtUtc: null, RowVer: 42 };

describe("datasheet form values round-trip through each update form schema", () => {
  it("key deliverables keep requirement, dates, assignees and list values", () => {
    const parsed = updateKeyDeliverableFormSchema.parse(
      deliverableFormValues({
        KeyDeliverableId: 5,
        ProjectId: 2,
        KeyRequirement: "Sign-off",
        RequestedDate: day("2026-10-02"),
        StartDate: day("2026-10-05"),
        Deadline: day("2026-11-30"),
        Color: "green",
        Priority: "Critical",
        Status: "Legacy status",
        AssigneeNames: "A, B",
        AssigneesJson: undefined,
        Assignees: [
          { id: 3, name: "A" },
          { id: 4, name: "B" },
        ],
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      keyDeliverableId: 5,
      rowVer: 42,
      projectId: 2,
      keyRequirement: "Sign-off",
      startDate: day("2026-10-05"),
      deadline: day("2026-11-30"),
      assigneeIds: [3, 4],
      priority: "Critical",
      status: "Legacy status",
    });
    // Colour follows status (ADR-0036).
    expect(parsed).not.toHaveProperty("color");
  });

  it("daily activities keep the status id, numbers and project-less scope", () => {
    const parsed = updateDailyActivityFormSchema.parse(
      dailyActivityFormValues({
        DailyActivityId: 9,
        ProjectId: null,
        ActivityStatusId: 12,
        ActivityStatus: "Not Started",
        Requester: "Erick",
        Task: "Call vendor",
        MyActivity: null,
        ActivityDate: null,
        Comments: null,
        RequestDate: day("2026-10-08"),
        Status: null,
        CompleteDate: null,
        ContactMethod: "Questions I have",
        TimeSpent: 2,
        AssignedTo: null,
        TaskType: "Technical",
        Progress: 50,
        KeyDeliverableId: null,
        BoardCardId: null,
        FinancialLineId: null,
        IsBillable: true,
        HourlyRateSnapshot: 42.5,
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      dailyActivityId: 9,
      projectId: null,
      activityStatusId: 12,
      requester: "Erick",
      task: "Call vendor",
      requestDate: day("2026-10-08"),
      contactMethod: "Questions I have",
      timeSpent: 2,
      taskType: "Technical",
      progress: 50,
      keyDeliverableId: null,
      isBillable: true,
      hourlyRateSnapshot: 42.5,
    });
  });

  it("stakeholders keep every field", () => {
    const parsed = updateStakeholderFormSchema.parse(
      stakeholderFormValues({
        StakeholderId: 3,
        ProjectId: 2,
        FirstName: "Gary",
        LastName: "Lee",
        DepartmentOrganization: "IT",
        ProjectRole: "Sponsor",
        RoleDescription: null,
        PhoneNumber: "555",
        PhoneExt: null,
        Mobile: null,
        EmailAddress: "gary@example.com",
        PhysicalLocation: null,
        OrgTitle: null,
        CommunicationPreference: "Meetings",
        EngagementLevel: "High",
        CommunicationPurpose: "Secure Approvals",
        KeyMessageStrategy: "Lead with the schedule risk, then the ask",
        CommunicationFrequency: "Milestone-Driven",
        AdditionalNotes: "Notes",
        Power: 0,
        Interest: 85,
        Stance: "Critic",
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      power: 0,
      interest: 85,
      stance: "Critic",
      stakeholderId: 3,
      firstName: "Gary",
      lastName: "Lee",
      emailAddress: "gary@example.com",
      communicationPreference: "Meetings",
      engagementLevel: "High",
      communicationPurpose: "Secure Approvals",
      keyMessageStrategy: "Lead with the schedule risk, then the ask",
      communicationFrequency: "Milestone-Driven",
      additionalNotes: "Notes",
    });
  });

  it("suppliers keep dates and rating", () => {
    const parsed = updateSupplierFormSchema.parse(
      supplierFormValues({
        SupplierId: 6,
        ProjectId: 2,
        SupplierName: "Acme",
        ContactPerson: null,
        EmailAddress: null,
        ContractStartDate: day("2026-01-01"),
        ContractEndDate: day("2026-12-31"),
        Rating: "Good",
        Address: null,
        ProvinceOrState: null,
        Country: "Canada",
        PostalCode: null,
        City: "Montreal",
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      supplierId: 6,
      supplierName: "Acme",
      contractEndDate: day("2026-12-31"),
      rating: "Good",
      city: "Montreal",
    });
  });

  it("Q&A records keep question, answer and list values", () => {
    const parsed = updateQuestionAnswerFormSchema.parse(
      questionAnswerFormValues({
        QuestionAnswerId: 1,
        ProjectId: 2,
        Question: "Budget?",
        Answer: "Yes",
        Category: "Budget",
        Priority: "High",
        AssignedTo: null,
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      questionAnswerId: 1,
      question: "Budget?",
      answer: "Yes",
      category: "Budget",
      priority: "High",
    });
  });

  it("assumptions and constraints keep the three list values both ways", () => {
    const row = {
      AssumptionConstraintId: 1,
      ProjectId: 2,
      Type: "Constraint",
      Description: "Fixed date",
      Validated: "Yes",
      Impact: "High",
      MitigationPlan: null,
      ...audit,
    };
    expect(
      updateAssumptionConstraintFormSchema.parse(assumptionConstraintFormValues(row)),
    ).toMatchObject({
      type: "Constraint",
      description: "Fixed date",
      validated: "Yes",
      impact: "High",
    });
    // Validated is a list, not a flag (ADR-0054): an unset one round-trips as null, and a label
    // an Admin added round-trips unchanged rather than collapsing to Yes or No.
    expect(
      updateAssumptionConstraintFormSchema.parse(
        assumptionConstraintFormValues({ ...row, Validated: null }),
      ).validated,
    ).toBeNull();
    expect(
      updateAssumptionConstraintFormSchema.parse(
        assumptionConstraintFormValues({ ...row, Validated: "Partly" }),
      ).validated,
    ).toBe("Partly");
  });

  it("risks and issues keep both rich fields, the five list values and the dates", () => {
    const description = "<p>The vendor may be late</p>";
    const mitigationPlan = "<p>Hold a two-week buffer</p>";
    const parsed = updateRiskIssueFormSchema.parse(
      riskIssueFormValues({
        RiskIssueId: 3,
        ProjectId: 2,
        Description: description,
        Category: "Risk",
        DateIdentified: day("2026-03-01"),
        Status: "Open",
        Priority: "High",
        Impact: "Low",
        Probability: "High",
        MitigationPlan: mitigationPlan,
        Owner: "Dana",
        DueDate: day("2026-04-01"),
        IssueType: null,
        RaisedBy: null,
        ReportAuthor: null,
        Severity: null,
        ImpactAnalysis: null,
        Recommendation: null,
        AffectedDeliverableId: null,
        ClosureDate: null,
        FormalReportRequired: false,
        DecisionId: null,
        DecisionSummary: null,
        DecisionDate: null,
        ApprovedBy: null,
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      riskIssueId: 3,
      rowVer: 42,
      description,
      mitigationPlan,
      category: "Risk",
      status: "Open",
      priority: "High",
      impact: "Low",
      probability: "High",
      owner: "Dana",
      dateIdentified: day("2026-03-01"),
      dueDate: day("2026-04-01"),
    });
  });

  it("objectives, keywords and parking-lot items keep their fields", () => {
    expect(
      updateObjectiveFormSchema.parse(
        objectiveFormValues({
          ObjectiveId: 1,
          ProjectId: 2,
          ObjectiveText: "Go live",
          QMeasurable: "Date",
          QSuccess: null,
          QAlignmentStrategy: null,
          ...audit,
        }),
      ),
    ).toMatchObject({ objectiveText: "Go live", qMeasurable: "Date" });
    expect(
      updateKeywordFormSchema.parse(
        keywordFormValues({
          KeywordId: 1,
          ProjectId: null,
          Keyword: "ERP",
          Definition: "Planning",
          ...audit,
        }),
      ),
    ).toMatchObject({ projectId: null, keyword: "ERP", definition: "Planning" });
    expect(
      updateParkingLotItemFormSchema.parse(
        parkingLotItemFormValues({
          ParkingLotItemId: 1,
          ProjectId: 2,
          ParkingLotItem: "Later",
          StakeholderId: 7,
          IsStrikethrough: true,
          Status: "Resolved",
          FollowUpActions: "Ask",
          Owner: "Ann",
          ...audit,
        }),
      ),
    ).toMatchObject({
      parkingLotItem: "Later",
      stakeholderId: 7,
      status: "Resolved",
      followUpActions: "Ask",
      owner: "Ann",
    });
  });

  it("to-dos keep the activity link, dates and list values", () => {
    const parsed = updateTodoItemFormSchema.parse(
      todoItemFormValues({
        TodoItemId: 4,
        ProjectId: 2,
        DailyActivityId: 9,
        ProjectOrActivity: "Daily Activity",
        TodoItem: "Call",
        StartDate: null,
        DueDate: day("2026-10-20"),
        Priority: "High",
        Status: "In Review",
        Assignee: "Ada",
        AssigneePersonId: 5,
        TodoType: "Follow-up",
        EffortHours: 2.5,
        Notes: null,
        SortKey: 3,
        InMyCalendar: false,
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      todoItemId: 4,
      projectId: 2,
      dailyActivityId: 9,
      projectOrActivity: "Daily Activity",
      todoItem: "Call",
      dueDate: day("2026-10-20"),
      priority: "High",
      status: "In Review",
      assignee: null,
      assigneePersonId: 5,
    });
  });

  it("a to-do for someone outside the directory keeps the typed name", () => {
    const parsed = updateTodoItemFormSchema.parse(
      todoItemFormValues({
        TodoItemId: 4,
        ProjectId: 2,
        DailyActivityId: null,
        ProjectOrActivity: "Project",
        TodoItem: "Call",
        StartDate: null,
        DueDate: null,
        Priority: "High",
        Status: "In Review",
        Assignee: "Ada",
        AssigneePersonId: null,
        TodoType: null,
        EffortHours: null,
        Notes: null,
        SortKey: 3,
        InMyCalendar: false,
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({ assignee: "Ada", assigneePersonId: null });
  });

  it("projects keep the charter's flags, money and dates", () => {
    const parsed = updateProjectFormSchema.parse(
      projectFormValues({
        ProjectId: 2,
        ProjectName: "ERP",
        ProjectManager: "Erick",
        BusinessAnalyst: null,
        ProjectDocs: null,
        ProjectSponsor: null,
        DateOfProject: null,
        ProblemStatement: "Slow",
        CurrentState: null,
        FutureState: null,
        UserImpact: null,
        Mandate: null,
        ProjectStatusCom: null,
        ExistBusMod: null,
        A1: true,
        DA: false,
        DAS: true,
        DO: false,
        FinancingSource: null,
        FinancingCost: 1500.5,
        RecurrentCost: null,
        PurchaseEquipment: true,
        EquipmentNotes: null,
        StartDate: day("2026-01-05"),
        EndDate: null,
        SimilarProject: false,
        ProjectPriority: "High",
        EstimatedCompletionDate: null,
        ProjectStatus: "In progress",
        ProjectPhase: "Planning",
        RiskLevel: "Low",
        PoRequisitionStatus: "Invoiced",
        RequisitionStatus: "Sent for Approval",
        DoNothing: "<p>Costs keep rising</p>",
        AlternativeSolutions: "<p>Buy, build, do nothing</p>",
        ExpectedBenefits: "<p>Two days a month back</p>",
        SuccessMetrics: "<p>Orders closed within a week</p>",
        EstimatedRoi: "18 months",
        ProjectScope: "<p>In: ordering. Out: payroll</p>",
        KeyDependencies: "<p>Waiting on the finance upgrade</p>",
        ObjectiveAlignment: ["Growth", "Sustainability"],
        GovernanceMode: "Standard",
        ...audit,
      }),
    );
    expect(parsed).toMatchObject({
      projectId: 2,
      projectName: "ERP",
      problemStatement: "Slow",
      a1: true,
      da: false,
      das: true,
      financingCost: 1500.5,
      purchaseEquipment: true,
      startDate: day("2026-01-05"),
      projectPriority: "High",
      projectStatus: "In progress",
      projectPhase: "Planning",
      riskLevel: "Low",
      poRequisitionStatus: "Invoiced",
      requisitionStatus: "Sent for Approval",
      doNothing: "<p>Costs keep rising</p>",
      alternativeSolutions: "<p>Buy, build, do nothing</p>",
      expectedBenefits: "<p>Two days a month back</p>",
      successMetrics: "<p>Orders closed within a week</p>",
      estimatedRoi: "18 months",
      projectScope: "<p>In: ordering. Out: payroll</p>",
      keyDependencies: "<p>Waiting on the finance upgrade</p>",
      // The datasheet never shows the objectives, so it sends no set flag and the update
      // reaches the proc with null — which leaves the project's own objectives untouched.
      objectiveAlignment: null,
    });
  });
  it("meetings keep every rich field whole, and the times, when another cell is edited", () => {
    const objective = "<p>Review the <strong>budget</strong></p><ul><li><p>Q1</p></li></ul>";
    const description = "<table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>";
    const conclusion =
      '<p style="text-align:center"><a href="https://example.com" rel="noopener noreferrer">Agreed</a></p>';
    const parsed = updateMeetingFormSchema.parse({
      ...meetingFormValues({
        MeetingId: 4,
        ProjectId: 2,
        Subject: "Steering",
        Objective: objective,
        DateReceived: day("2026-10-01"),
        Description: description,
        Location: "Board room",
        StartDate: day("2026-10-09"),
        StartTime: "09:00",
        EndTime: "10:30",
        Conclusion: conclusion,
        NextMeeting: day("2026-10-16"),
        FollowupAction: "Minutes out",
        MeetingFormat: null,
        MeetingLink: null,
        NextMeetingLink: null,
        PrintLayoutJson: null,
        ...audit,
      }),
      location: "Room 2",
    });
    expect(parsed).toMatchObject({
      meetingId: 4,
      rowVer: 42,
      subject: "Steering",
      objective,
      description,
      conclusion,
      location: "Room 2",
      startDate: day("2026-10-09"),
      startTime: "09:00",
      endTime: "10:30",
      dateReceived: day("2026-10-01"),
      nextMeeting: day("2026-10-16"),
    });
  });
});
