import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MinutesDocument, type RichRenderer } from "../components/minutes-document";
import {
  carriedOverActionSchema,
  meetingRowSchema,
  workspaceActionItemSchema,
  workspaceAgendaItemSchema,
  workspaceDiscussionPointSchema,
  workspaceFollowUpSchema,
  workspaceParticipantSchema,
  workspaceSectionSchema,
  type MeetingWorkspace,
} from "../schemas/meeting";
import type { MinutesLayout } from "../schemas/print-layout";

/** One meeting with something in every section, for the print layout's tests. */
export const PROJECT = 7;
export const ME = 3;

export function workspace(): MeetingWorkspace {
  return {
    meeting: meetingRowSchema.parse({
      MeetingId: 2,
      ProjectId: PROJECT,
      Subject: "Steering board",
      Objective: "<p>Agree the budget</p>",
      DateReceived: new Date("2026-03-04T00:00:00Z"),
      Description: "<p>Quarterly review</p>",
      Location: "Room 2",
      StartDate: new Date("2026-03-02T00:00:00Z"),
      StartTime: null,
      EndTime: null,
      Conclusion: "<p>Budget agreed</p>",
      NextMeeting: null,
      FollowupAction: null,
      CreatedAtUtc: new Date("2026-03-01T00:00:00Z"),
      UpdatedAtUtc: null,
      RowVer: 10,
    }),
    agendaItems: [
      workspaceAgendaItemSchema.parse({
        MeetingAgendaItemId: 1,
        AgendaItem: "Budget",
        SortOrder: 1,
        RowVer: 1,
      }),
    ],
    discussionPoints: [
      workspaceDiscussionPointSchema.parse({
        MeetingDiscussionPointId: 5,
        AgendaItemId: 1,
        DiscussionPoint: "<p>Over by 5%</p>",
        SortOrder: 1,
        RowVer: 1,
        DecisionId: null,
        DecisionNumber: null,
        AssumptionConstraintId: null,
      }),
    ],
    actionItems: [
      workspaceActionItemSchema.parse({
        MeetingActionItemId: 9,
        AgendaItemId: 1,
        DiscussionPointId: 5,
        Action: "Send the revised budget",
        AssignedToStakeholderId: 4,
        AssigneeName: "Gary Cantrall",
        DueDate: "2026-03-20",
        Status: "in-progress",
        OnHoldReason: null,
        SortOrder: 1,
        RowVer: 1,
      }),
    ],
    followUps: [
      workspaceFollowUpSchema.parse({
        MeetingActionFollowUpId: 11,
        MeetingActionItemId: 9,
        FollowUp: "Chase finance",
        AssignedToStakeholderId: null,
        AssigneeName: null,
        FollowUpDate: null,
        DueDate: null,
        SortOrder: 1,
        RowVer: 1,
      }),
    ],
    sections: [
      workspaceSectionSchema.parse({
        MeetingMinutesSectionId: 21,
        SectionKey: null,
        Title: "Risks raised",
        Body: "<p>Supplier delay</p>",
        SortOrder: 1,
        RowVer: 1,
      }),
    ],
    carriedOver: [
      carriedOverActionSchema.parse({
        MeetingActionItemId: 30,
        Action: "Book the venue",
        Status: "in-progress",
        OnHoldReason: null,
        AssignedToStakeholderId: null,
        AssigneeName: null,
        DueDate: "2026-02-01",
        RowVer: 1,
        FromMeetingId: 1,
        FromSubject: "Kick-off",
        FromStartDate: "2026-01-10",
      }),
    ],
    participants: [
      workspaceParticipantSchema.parse({
        MeetingParticipantId: 1,
        StakeholderId: 4,
        Label: "Gary Cantrall - Finance",
        IsApology: false,
        IsChair: true,
        StakeholderIsDeleted: false,
        GuestName: null,
        GuestOrganization: null,
        RowVer: 1,
      }),
      workspaceParticipantSchema.parse({
        MeetingParticipantId: 2,
        StakeholderId: 6,
        Label: "Ann Lee - Legal",
        IsApology: true,
        IsChair: false,
        StakeholderIsDeleted: false,
        GuestName: null,
        GuestOrganization: null,
        RowVer: 1,
      }),
    ],
    participantsStamp: 1,
    stamp: 1,
  };
}

export const plainRich: RichRenderer = (_ref, html) => createElement("div", null, html);

export function render(layout: MinutesLayout, ws: MeetingWorkspace = workspace()): string {
  return renderToStaticMarkup(
    createElement(MinutesDocument, {
      workspace: ws,
      layout,
      projectName: "Bridge works",
      today: "2026-03-10",
      rich: plainRich,
    }),
  );
}
